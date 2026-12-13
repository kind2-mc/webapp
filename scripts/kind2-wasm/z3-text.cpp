// Z3 for Kind 2 in WebAssembly: instances that take SMT-LIB text and answer
// what the Z3 binary would print, so that Kind 2 talks to them as to a Z3
// process.
//
//   int id = kind2_z3_new("-smt2\n-in");                        // the options of a command line
//   kind2_z3_eval(id, "(set-option :print-success true)", 0);   // "success\n"
//   kind2_z3_eval(id, "(check-sat)", 1000);   // "sat\n", or "unknown (TIMEOUT)\n" after 1 s
//   kind2_z3_delete(id);
//
// Z3 is built without threads: a call holds the thread until it returns.

#include <emscripten.h>
#include <z3.h>

#include <map>
#include <sstream>
#include <string>

namespace {

struct Instance
{
  Z3_context ctx;
  int limit = 0;  // :timeout, in milliseconds; 0 for none
};

std::map<int, Instance> instances;
int next_id = 1;
// The answer of the last call, valid until the next one.
std::string answer;

std::string quote(const std::string& message)
{
  std::string s = "\"";
  for (char c : message) s += c == '"' ? std::string("\"\"") : std::string(1, c);
  return s + "\"";
}

// Errors are checked after each call, with Z3_get_error_code: the default
// handler would end the program.
void ignoreError(Z3_context, Z3_error_code) {}

// What Z3 prints for [text], or an error
std::string eval(Z3_context ctx, const std::string& text)
{
  Z3_string out = Z3_eval_smtlib2_string(ctx, text.c_str());
  Z3_error_code e = Z3_get_error_code(ctx);
  if (e != Z3_OK) return "(error " + quote(Z3_get_error_msg(ctx, e)) + ")\n";
  return out ? std::string(out) : std::string();
}

bool endsWith(const std::string& s, const std::string& suffix)
{
  return s.size() >= suffix.size()
         && s.compare(s.size() - suffix.size(), suffix.size(), suffix) == 0;
}

}  // namespace

extern "C" {

// A new instance, with the options of a command line, one per line. Kind 2
// gives -smt2 -in, which is what this is, and -T:<seconds>, the time the
// process may run: here the calls of Kind 2 are given the time left.
EMSCRIPTEN_KEEPALIVE int kind2_z3_new(const char* options)
{
  (void)options;
  Z3_config cfg = Z3_mk_config();
  Z3_context ctx = Z3_mk_context(cfg);
  Z3_del_config(cfg);
  Z3_set_error_handler(ctx, ignoreError);
  int id = next_id++;
  instances[id] = Instance{ctx};
  return id;
}

// Runs the commands of the text, each check taking at most [ms] milliseconds
// (0: no limit); returns what Z3 prints for them. A check that runs out of
// time answers "unknown (TIMEOUT)", as cvc5 does.
EMSCRIPTEN_KEEPALIVE const char* kind2_z3_eval(int id, const char* text, int ms)
{
  auto it = instances.find(id);
  if (it == instances.end())
  {
    answer = "(error \"the solver instance was deleted\")\n";
    return answer.c_str();
  }
  Instance& in = it->second;
  if (ms != in.limit)
  {
    // What it prints, "success" with :print-success, is not Kind 2's
    std::ostringstream opt;
    opt << "(set-option :timeout " << (ms > 0 ? ms : 4294967295u) << ")";
    eval(in.ctx, opt.str());
    in.limit = ms;
  }
  double start = emscripten_get_now();
  answer = eval(in.ctx, text);
  double elapsed = emscripten_get_now() - start;
  // Z3 answers "unknown" when its time runs out. One that Kind 2 limited
  // itself, with (check-sat-using (try-for ...)), stops well before ms.
  if (ms > 0 && elapsed >= 0.9 * ms && endsWith(answer, "unknown\n"))
  {
    std::string reason = eval(in.ctx, "(get-info :reason-unknown)");
    if (reason.find("timeout") != std::string::npos
        || reason.find("canceled") != std::string::npos)
      answer = answer.substr(0, answer.size() - 1) + " (TIMEOUT)\n";
  }
  return answer.c_str();
}

EMSCRIPTEN_KEEPALIVE void kind2_z3_delete(int id)
{
  auto it = instances.find(id);
  if (it == instances.end()) return;
  Z3_del_context(it->second.ctx);
  instances.erase(it);
}

EMSCRIPTEN_KEEPALIVE const char* kind2_z3_version()
{
  unsigned major, minor, build, revision;
  Z3_get_version(&major, &minor, &build, &revision);
  std::ostringstream out;
  out << "Z3 version " << major << "." << minor << "." << build << " - 32 bit\n";
  answer = out.str();
  return answer.c_str();
}

}  // extern "C"
