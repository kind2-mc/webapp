// cvc5 for Kind 2 in WebAssembly: instances that take SMT-LIB text and answer
// what the cvc5 binary would print, so that Kind 2 talks to them as to a
// cvc5 process.
//
//   int id = kind2_cvc5_new("--lang=smt2\n--incremental");      // the options of a command line
//   kind2_cvc5_eval(id, "(set-option :print-success true)", 0);   // "success\n"
//   kind2_cvc5_eval(id, "(check-sat)", 1000);   // "sat\n", or "unknown (TIMEOUT)\n" after 1 s
//   kind2_cvc5_delete(id);

#include <cvc5/cvc5.h>
#include <cvc5/cvc5_parser.h>
#include <emscripten.h>
#include <string.h>
#include <sys/resource.h>
#include <time.h>

#include <iostream>
#include <map>
#include <memory>
#include <sstream>
#include <string>
#include <variant>
#include <vector>

using namespace cvc5;
using namespace cvc5::parser;

namespace {

struct Instance
{
  TermManager tm;
  Solver solver{tm};
  SymbolManager sm{tm};
  InputParser parser{&solver, &sm};
  int limit = 0;  // tlimit-per, in milliseconds; 0 for none
};

std::map<int, std::unique_ptr<Instance>> instances;
int next_id = 1;
// The answer of the last call, valid until the next one.
std::string answer;

std::string quote(const std::string& message)
{
  std::string s = "\"";
  for (char c : message) s += c == '"' ? std::string("\"\"") : std::string(1, c);
  return s + "\"";
}

// --lang=smt2, --incremental, --no-x, --tlimit=1000, --x value
void setOptions(Solver& solver, const std::vector<std::string>& args)
{
  for (size_t i = 0; i < args.size(); ++i)
  {
    std::string arg = args[i];
    if (arg.rfind("--", 0) != 0) continue;
    arg = arg.substr(2);
    std::string name = arg, value;
    bool hasValue = false;
    size_t eq = arg.find('=');
    if (eq != std::string::npos)
    {
      name = arg.substr(0, eq);
      value = arg.substr(eq + 1);
      hasValue = true;
    }
    if (name == "lang" || name == "input-language") continue;  // SMT-LIB, below
    try
    {
      if (!hasValue && name.rfind("no-", 0) == 0)
      {
        solver.setOption(name.substr(3), "false");
        continue;
      }
      if (!hasValue)
      {
        OptionInfo info = solver.getOptionInfo(name);
        if (std::holds_alternative<OptionInfo::ValueInfo<bool>>(info.valueInfo))
          value = "true";
        else if (i + 1 < args.size())
          value = args[++i];
      }
      solver.setOption(name, value);
    }
    catch (const std::exception& e)
    {
      std::cerr << "kind2-cvc5: option --" << arg << ": " << e.what() << std::endl;
    }
  }
}

}  // namespace

// Emscripten 6.0.3 writes past the struct of getrusage() (cvc5 requires
// 6.0.8 for that reason). This one, linked first, is used instead: the time
// of the process, nothing else.
extern "C" int getrusage(int, struct rusage* usage)
{
  memset(usage, 0, sizeof *usage);
  clock_t c = clock();
  usage->ru_utime.tv_sec = c / CLOCKS_PER_SEC;
  usage->ru_utime.tv_usec = (c % CLOCKS_PER_SEC) * (1000000 / CLOCKS_PER_SEC);
  return 0;
}

extern "C" {

// A new instance, with the options of a command line, one per line.
EMSCRIPTEN_KEEPALIVE int kind2_cvc5_new(const char* options)
{
  std::vector<std::string> args;
  std::istringstream lines(options);
  for (std::string line; std::getline(lines, line);) args.push_back(line);
  auto instance = std::make_unique<Instance>();
  setOptions(instance->solver, args);
  instance->parser.setIncrementalStringInput(modes::InputLanguage::SMT_LIB_2_6, "kind2");
  int id = next_id++;
  instances[id] = std::move(instance);
  return id;
}

// Runs the commands of the text, each check taking at most [ms] milliseconds
// (0: no limit); returns what cvc5 prints for them.
EMSCRIPTEN_KEEPALIVE const char* kind2_cvc5_eval(int id, const char* text, int ms)
{
  auto it = instances.find(id);
  if (it == instances.end())
  {
    answer = "(error \"the solver instance was deleted\")\n";
    return answer.c_str();
  }
  Instance& in = *it->second;
  std::ostringstream out;
  try
  {
    if (ms != in.limit)
    {
      in.solver.setOption("tlimit-per", std::to_string(ms));
      in.limit = ms;
    }
    // A parser for each call: the symbols declared so far are in the symbol
    // manager. appendIncrementalStringInput alone does the same, as the parser
    // has read all of the previous text, but cvc5 1.4.2 then refuses the next
    // call ("Must call setIncrementalStringInput prior to using
    // appendIncrementalStringInput").
    in.parser.setIncrementalStringInput(modes::InputLanguage::SMT_LIB_2_6, "kind2");
    in.parser.appendIncrementalStringInput(text);
    for (Command cmd = in.parser.nextCommand(); !cmd.isNull(); cmd = in.parser.nextCommand())
    {
      cmd.invoke(&in.solver, &in.sm, out);
    }
  }
  catch (const std::exception& e)
  {
    out << "(error " << quote(e.what()) << ")" << std::endl;
  }
  answer = out.str();
  return answer.c_str();
}

EMSCRIPTEN_KEEPALIVE void kind2_cvc5_delete(int id) { instances.erase(id); }

EMSCRIPTEN_KEEPALIVE const char* kind2_cvc5_version()
{
  TermManager tm;
  Solver solver(tm);
  answer = "This is cvc5 version " + solver.getVersion() + "\n";
  return answer.c_str();
}

}  // extern "C"
