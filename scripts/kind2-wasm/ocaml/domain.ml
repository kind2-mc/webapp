(* Domain, for Kind 2 in WebAssembly: a domain is a fiber (see Fibers).

   Inside the library of Kind 2 this module takes the place of
   Stdlib.Domain. Domain-local storage is kept per fiber, so that each
   engine has its own, as in its own domain. *)

type id = int

type 'a t = { id : id ; mutable result : ('a, exn) result option }

let self () = !Fibers.current

let get_id d = d.id

module DLS = struct
  type 'a key = {
    values : (id, 'a) Hashtbl.t ;  (* by fiber *)
    init : unit -> 'a ;
  }

  (* What a new domain gets from its parent, for the keys made with
     [split_from_parent]: [pass parent child] *)
  let inheritors : (id -> id -> unit) list ref = ref []

  let get_in k fiber =
    match Hashtbl.find_opt k.values fiber with
    | Some v -> v
    | None ->
      let v = k.init () in
      Hashtbl.replace k.values fiber v ;
      v

  let new_key ?split_from_parent init =
    let k = { values = Hashtbl.create 8 ; init } in
    Option.iter
      (fun split ->
        inheritors :=
          (fun parent child ->
            Hashtbl.replace k.values child (split (get_in k parent)))
          :: !inheritors)
      split_from_parent ;
    k

  let get k = get_in k (self ())

  let set k v = Hashtbl.replace k.values (self ()) v
end

let spawn f =
  let id = Fibers.fresh_id () in
  let d = { id ; result = None } in
  let parent = self () in
  List.iter (fun pass -> pass parent id) !DLS.inheritors ;
  Fibers.start id (fun () ->
    d.result <- Some (try Ok (f ()) with e -> Error e)) ;
  d

let rec join d =
  match d.result with
  | Some (Ok v) -> v
  | Some (Error e) -> raise e
  | None -> Fibers.yield () ; join d

let recommended_domain_count () = 1

let cpu_relax () = Fibers.yield ()

let is_main_domain () = self () = 0
