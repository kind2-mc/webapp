(* Condition, for Kind 2 in WebAssembly, where domains are fibers (see
   Fibers). Inside the library of Kind 2 this module takes the place of
   Stdlib.Condition.

   [wait] lets the other fibers run once, then returns: a spurious wakeup,
   which the callers of [wait] check for in a loop, as they must. *)

type t = unit

let create () = ()

let signal () = ()

let broadcast () = ()

let wait () m =
  Mutex.unlock m ;
  Fibers.yield () ;
  Mutex.lock m
