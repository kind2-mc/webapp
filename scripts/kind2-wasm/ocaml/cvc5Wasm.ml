(* The solver of Kind 2 in WebAssembly: cvc5 in the same worker, as a library
   (scripts/kind2-wasm/cvc5-text.cpp), instead of a process. The page sets
   [globalThis.kind2Cvc5]:

     { create(options) -> id, eval(id, text, ms) -> answer, delete(id), version() }

   [ms] is the time cvc5 may take for each check, 0 for no limit.

   SMTLIBSolver writes a command with [send] and reads its answer through
   the lexing buffer of [refill], as from the pipe of a process:

     let c = Cvc5Wasm.connect [| "cvc5"; "--lang=smt2"; "--incremental" |] in
     Cvc5Wasm.send (Cvc5Wasm.id c) "(check-sat)" ;
     Lexing.from_function (Cvc5Wasm.refill c)    (* reads "sat\n" *)
*)

open Js_of_ocaml

let bridge () = Js.Unsafe.get Js.Unsafe.global "kind2Cvc5"

let call name args = Js.Unsafe.meth_call (bridge ()) name args

type t = {
  id : int ;
  pending : Buffer.t ;          (* Commands not run yet *)
  mutable answer : string ;     (* What cvc5 printed for them *)
  mutable read : int ;          (* How much of it was read *)
}

let instances : (int, t) Hashtbl.t = Hashtbl.create 16

(* The wall clock timeout of Kind 2, as a time of day; 0 for none.

   Natively Kind 2 stops a solver at the timeout by killing its process. In
   WebAssembly a call to cvc5 holds the only thread until it returns, so
   each call is given the time left (tlimit-per), and answers unknown when
   it runs out: Kind 2 then finds its timeout passed. *)
let deadline = ref 0.

let set_deadline seconds =
  deadline := if seconds > 0. then Unix.gettimeofday () +. seconds else 0.

(* Milliseconds left, at least 1; 0 for no limit *)
let time_left () =
  if !deadline = 0. then 0
  else max 1 (int_of_float ((!deadline -. Unix.gettimeofday ()) *. 1000.))

let id c = c.id

(* A file descriptor for the fields of a solver instance that hold the pipes
   of a process: never used *)
let no_descr : Unix.file_descr = Obj.magic (-1)

(* An instance of cvc5, with the options of a command line (its first
   element is the name of the executable) *)
let connect (cmd : string array) =
  let options =
    Array.to_list cmd |> List.tl |> String.concat "\n" |> Js.string
  in
  let id : Js.number Js.t = call "create" [| Js.Unsafe.inject options |] in
  let c =
    { id = int_of_float (Js.float_of_number id) ;
      pending = Buffer.create 256 ; answer = "" ; read = 0 }
  in
  Hashtbl.replace instances c.id c ;
  c

let find id = Hashtbl.find instances id

let send id command =
  let c = find id in
  Buffer.add_string c.pending command ;
  Buffer.add_char c.pending '\n'

let eval id text ms : string =
  Js.to_string
    (call "eval"
       [| Js.Unsafe.inject id ; Js.Unsafe.inject (Js.string text) ;
          Js.Unsafe.inject ms |] : Js.js_string Js.t)

(* The time a check of an engine takes at first, in milliseconds.

   Natively the engines run in parallel. Here they take turns, and a check
   holds the only thread until cvc5 returns: a hard check of one engine
   would starve the others, one of which may have the answer at once. So a
   check that takes longer is stopped, the other engines run, and it runs
   again for twice as long: at most twice the time it takes alone. *)
let first_slice = 1000

let timed_out answer = String.starts_with ~prefix:"unknown (TIMEOUT)" answer

let run c =
  let text = Buffer.contents c.pending in
  Buffer.clear c.pending ;
  let sliced = Fibers.in_fiber () && String.starts_with ~prefix:"(check-sat" text in
  let rec attempt slice =
    let left = time_left () in
    let limit = if sliced && (left = 0 || slice < left) then slice else left in
    let answer = eval c.id text limit in
    if sliced && limit = slice && timed_out answer then (
      Fibers.yield () ;
      if Hashtbl.mem instances c.id then attempt (2 * slice)
      else "(error \"the solver instance was deleted\")\n")
    else answer
  in
  let answer = attempt first_slice in
  (* "unknown (TIMEOUT)" is two answers to Kind 2: "unknown", as the binary
     prints without a time limit *)
  c.answer <-
    (if String.starts_with ~prefix:"unknown (" answer then "unknown\n" else answer) ;
  c.read <- 0

(* For [Lexing.from_function]: the answer to the commands sent, which cvc5
   runs when it is first read. 0 is the end of the input. *)
let refill c bytes n =
  if c.read >= String.length c.answer && Buffer.length c.pending > 0 then run c ;
  let k = min n (String.length c.answer - c.read) in
  Bytes.blit_string c.answer c.read bytes 0 k ;
  c.read <- c.read + k ;
  k

(* After an answer is read: a command sent without reading its answer is
   run, and what is left unread is dropped, so that it is not taken for the
   answer to the next command *)
let drop_unread id =
  let c = find id in
  if Buffer.length c.pending > 0 then run c ;
  c.read <- String.length c.answer

let delete id =
  if Hashtbl.mem instances id then (
    Hashtbl.remove instances id ;
    ignore (call "delete" [| Js.Unsafe.inject id |]))

let version () : string =
  Js.to_string (call "version" [||] : Js.js_string Js.t)
