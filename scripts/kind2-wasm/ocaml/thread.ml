(* Thread, for Kind 2 in WebAssembly: a thread is a fiber (see Fibers).
   Inside the library of Kind 2 this module takes the place of the threads
   library, whose runtime WebAssembly does not have. *)

type t = int

let create f x =
  let id = Fibers.fresh_id () in
  Fibers.start id (fun () -> try f x with _ -> ()) ;
  id

let self () = !Fibers.current

let id t = t

let yield = Fibers.yield

(* A fiber lets the others run for [seconds]. The main program runs each
   ready fiber once: the engines do their work while it waits, and it polls
   again. *)
let delay seconds =
  if Fibers.in_fiber () then (
    let deadline = Unix.gettimeofday () +. seconds in
    Fibers.yield () ;
    while Unix.gettimeofday () < deadline do Fibers.yield () done)
  else Fibers.yield ()

(* No signals in WebAssembly *)
let sigmask _ _ = []
