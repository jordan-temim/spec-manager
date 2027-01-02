"""Fail if the plugin's code runs a command beyond its list, or one built at run time.

A check of the author's own code, for mistakes: no sandbox. It reads the plugin's code:
every .ts, .tsx, .mts, .cts, .js, .jsx, .mjs and .cjs file of its folder, wherever it sits
(hooks/, lib/, its top), but in .github/, docs/, .claude-plugin/types/ (written by Claude
Code) and any node_modules/, and the tests aside (`.test.` in the name). A test file is not
read, so the mod's own files may not import one, in whatever case (`./x.TEST`), nor a file
of a folder not read, nor may hooks/hooks.json load one: what it runs would go unread.
Nor may it import a package (npm's, node:child_process) or a file by an absolute path:
only its own files, by a relative path, and claude-code.
Every `process` in the code must be `$.process.run([...], {...})`, its command written
out in the source, word for word one of ALLOWED: a command assembled from variables could
be anything, and `process` reached any other way ($ under another name, destructured,
optional chaining, a name written with a `\\u` escape) would hide its calls. Each openspec
run passes `env: OPENSPEC_ENV` (its telemetry off, git refused) once, and every run one
`timeoutMs` with a value. `openspec list --json` alone may pass OPENSPEC_ENV_DOWNLOADS,
which lets git download presets, and the code may hold one such run.

Comments, strings and regular expressions are read as such, to find the calls and read
their commands and options: a call in a comment is not one, an apostrophe in a comment
opens no string, a `/` after `void`, `in`, `typeof`... opens a regular expression. Then a
second reading, of the raw text line by line, makes sure that reading missed nothing. It
passes over only the lines both readings take for comments and nothing else (`//` lines,
`/* ... */` blocks opened at a line's start, a .tsx's `{/* ... */}`; in a file that may
hold JSX, none holding a `{`, which there may open code after a text's `//`), and there
every `$.process.run(` must be one the first reading checked, at its very place. And the
word `process` is refused anywhere else but in `$.process.run(`: in a string ("process
exited"), in a .tsx's text, in a comment after code on its line or in a `/*` opened
mid-line. Write it in a comment line of its own. So is a `\\u` escape spelling a letter,
a digit, `_` or `$`, even in a string.

Its tests, run by the CI right after this check:
- .github/commands-check-unit-test.py (unittest) calls blanked(), comment_lines() and
  check() on small snippets: templates nested or holding code or a regular expression,
  a quoted string ending at its line, a .tsx's text and closing tags, a regular expression
  after `=>` or a keyword, comment lines and a .tsx's {/* */}, options missing, in a
  variable or spread, a run hidden in a string or a template's text, the files read and
  those not, hooks/hooks.json's modules, names written with escapes;
- .github/commands-check-test.py runs the script itself on whole folders, each case to
  pass or to be refused for a given reason.

    python3 .github/commands-check.py [plugin folder, this file's parent's by default]
"""
import json
import os
import pathlib
import re
import sys

# Each command, word for word
ALLOWED = {
    ("openspec", "list", "--json"),
    ("openspec", "status", "--all", "--json"),
    ("openspec", "list", "--specs", "--sort", "name", "--json"),
    ("openspec", "list", "--archived", "--json"),
}

# After one of these, a `/` opens a regular expression rather than a division. Not `<`
# nor `>`: in a .tsx, `</Text>` closes a tag, it opens no regular expression
REGEX_BEFORE = set("(,=:[!&|?{};+-*%~^") | {""}
# Nor after one of these words, unless it is a property (`o.in / 2`): `void /x/`. A word
# that is a name (`const of = 2; of / 2`) is then read as opening one, which can only
# make the check refuse more, never let a run through
REGEX_AFTER_WORDS = {"return", "typeof", "case", "void", "delete", "in", "of", "instanceof", "new", "throw", "do", "else", "yield", "await"}

# The plugin's code: every file with one of these extensions, wherever it sits, but in
# NOT_READ's folders, and test files (`.test.` in the name), which the mod's code may not
# load (refused below)
SOURCE_SUFFIXES = {".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"}
# Folders that are not the plugin's code: its CI, its docs, the types Claude Code writes
# into it, installed packages (at any depth) and git's own
NOT_READ_AT_TOP = {(".github",), ("docs",), (".claude-plugin", "types")}
NOT_READ_ANYWHERE = {"node_modules", ".git"}
# Where Claude Code loads the mod from: {"modules": ["./register.tsx", ...]}, paths from
# hooks/
HOOKS_JSON = pathlib.Path("hooks", "hooks.json")
# Files where JSX is written: a `}/` is a tag's or its text's there. And files a loader may
# read JSX in, where a `//` or a `/*` can be a text's and the `{...}` after it code: every
# extension but TypeScript's own, which holds no JSX
JSX_SUFFIXES = {".tsx", ".jsx"}
NO_JSX_SUFFIXES = {".ts", ".mts", ".cts"}
# The one module the mod's code may import by name: Claude Code's own. Any other, a
# package (npm's, node:child_process) or an absolute path, holds code this check does not
# read. claude-code/testing is the tests', which are not read
PACKAGES_ALLOWED = {"claude-code"}


def blanked(text, is_tsx=False):
    """Two copies of the text, the same length, newlines kept: `code` with comments
    blanked; `bare` with the contents of strings, template literals and regular
    expressions blanked too (their quotes kept). A template's `${...}` is code, read as
    code, templates nested in it included. A '...' or "..." string ends at its line's end,
    as in JavaScript: an apostrophe in a .tsx's text (<Text>Pas d'archive</Text>) blanks
    the rest of that line at most, never the lines after it"""
    code, bare = list(text), list(text)
    i, n = 0, len(text)
    last = ""  # the last character of code seen, spaces aside
    # One entry per template literal under way: how many `{` its current `${...}` has
    # opened. Empty: the scan is in plain code. A template's own text is scanned apart
    braces = []

    def blank(start, end, both):
        for k in range(start, end):
            if text[k] != "\n":
                bare[k] = " "
                if both:
                    code[k] = " "

    def before(at):
        """Where the code before `at` ends, comments and spaces aside: -1 at the start"""
        k = at - 1
        while k >= 0 and code[k].isspace():
            k -= 1
        return k

    def word_before(at):
        """The word the code before `at` ends on, if it is one and no property (`o.in`):
        read on the code with the comments before it blanked, so a word in a comment is
        none and a comment between the word and the `/` hides nothing"""
        end = before(at) + 1
        k = end - 1
        while k >= 0 and (code[k].isalnum() or code[k] in "_$"):
            k -= 1
        k_before = before(k + 1)
        return "" if k_before >= 0 and code[k_before] == "." else "".join(code[k + 1 : end])

    def template(start):
        """Scan a template's text from `start`; return where code takes over, and the `last`
        character code goes on from: just past its closing backtick (popping it), a value
        ended, so "`"; or just past a `${`, an expression starting, so "{", after which a
        `/` opens a regular expression"""
        j = start
        while j < n and text[j] != "`" and not (text[j] == "$" and text[j + 1 : j + 2] == "{"):
            j += 2 if text[j] == "\\" else 1
        blank(start, min(j, n), False)
        if j >= n:
            braces.pop()
            return n, "`"
        if text[j] == "`":
            braces.pop()
            return j + 1, "`"
        return j + 2, "{"

    while i < n:
        ch, nxt = text[i], text[i + 1] if i + 1 < n else ""
        if ch == "/" and nxt == "/":
            end = text.find("\n", i)
            end = n if end < 0 else end
            blank(i, end, True)
            i = end
        elif ch == "/" and nxt == "*":
            end = text.find("*/", i + 2)
            end = n if end < 0 else end + 2
            blank(i, end, True)
            i = end
        elif ch == "`":
            braces.append(0)
            i, last = template(i + 1)
        elif ch == "{" and braces:
            braces[-1] += 1
            i, last = i + 1, ch
        elif ch == "}" and braces:
            if braces[-1] == 0:
                # The end of a ${...}: back to the template's own text
                i, last = template(i + 1)
            else:
                braces[-1] -= 1
                i, last = i + 1, ch
        elif ch in "'\"":
            j = i + 1
            while j < n and text[j] != ch and text[j] != "\n":
                j += 2 if text[j] == "\\" else 1
            blank(i + 1, min(j, n), False)
            i, last = (j + 1 if j < n and text[j] == ch else j), ch
        elif ch == "/" and not (last == "}" and (nxt == ">" or is_tsx)) and (
            # After a `}`, a .tsx's `/` is a tag's (`prop={x}/>`) or its text's
            # (`<Text>{a}/{b}</Text>`): no regular expression there. In a .ts, a `}` ends a
            # block, and a `/` after it may open one; `}/>` never does
            last in REGEX_BEFORE
            # After an arrow's `=>` (a `>` alone, as in a .tsx tag, opens none)
            or (last == ">" and before(before(i)) >= 0 and code[before(before(i))] == "=")
            or word_before(i) in REGEX_AFTER_WORDS
        ):
            j, in_class = i + 1, False
            while j < n and text[j] != "\n" and (text[j] != "/" or in_class):
                if text[j] == "\\":
                    j += 1
                elif text[j] == "[":
                    in_class = True
                elif text[j] == "]":
                    in_class = False
                j += 1
            blank(i + 1, min(j, n), False)
            i, last = j + 1, "/"
        else:
            if not ch.isspace():
                last = ch
            i += 1
    return "".join(code), "".join(bare)


def comment_lines(text, code, jsx=False):
    """The lines that are comments and nothing else, as both readings say: on the raw
    text, a `//` line, or a line of a `/* ... */` block (opened at the start of a line)
    with nothing after its `*/`; and in `code`, the scan's copy with comments blanked, a
    line left blank. A .tsx's comment, `{/* ... */}`, counts as one too: its `{` before
    the `/*` and its `}` after the `*/` are all the code its lines may hold. A line only
    one of the readings takes for a comment is read as code: a mistake of either can no
    longer hide a line from the other. A block counts only from a first line both take for
    a comment's: a template's last line starting with `/*` opens none, even should the
    scan go astray on the lines after it.

    `jsx`, in a file a loader may read JSX in: there a `//` or a `/*` may be a text's, and
    a `{...}` after it on its line code (`<Text>// {f()}</Text>`). A comment line holding
    a `{` (but the `{` of a `{/*`) is read as code, and so are a block's lines from its
    first `{` on: a brace in a comment costs at most the word process written there"""
    lines, in_block, block_ok, tainted = set(), False, False, False
    code_lines = code.split("\n")
    blank = lambda number: re.fullmatch(r"\s*\{?\s*\}?\s*", code_lines[number - 1]) is not None  # noqa: E731
    for number, line in enumerate(text.split("\n"), 1):
        if in_block or re.match(r"\s*\{?\s*/\*", line):
            if not in_block:
                start = line.find("/*") + 2
                block_ok, tainted = blank(number), False
            else:
                start = 0
            closed = line.find("*/", start)
            tainted = tainted or (jsx and "{" in line[start : closed if closed >= 0 else len(line)])
            in_block = closed < 0 and block_ok
            raw = block_ok and not tainted and (closed < 0 or line[closed + 2 :].strip() in ("", "}"))
        else:
            opened = re.match(r"\s*//", line)
            raw = opened is not None and not (jsx and "{" in line[opened.end() :])
        if raw and blank(number):
            lines.add(number)
    return lines


def closing(bare, start, opening, close):
    """Index just past the bracket matching bare[start]; strings and comments are already
    blanked, so their brackets do not count. -1 when it is never closed"""
    depth = 0
    for i in range(start, len(bare)):
        if bare[i] == opening:
            depth += 1
        elif bare[i] == close:
            depth -= 1
            if depth == 0:
                return i + 1
    return -1


def words(argv):
    """The array's words, each a plain string literal; None as soon as one is not"""
    out = []
    for part in [p.strip() for p in argv.split(",") if p.strip()]:
        literal = re.fullmatch(r"'([^'\\`$]*)'|\"([^\"\\`$]*)\"", part)
        if not literal:
            return None
        out.append(literal.group(1) if literal.group(1) is not None else literal.group(2))
    return tuple(out)


# The one command that may let git download presets, once in the code
MAY_DOWNLOAD = ("openspec", "list", "--json")


def init_problems(init, command, env="OPENSPEC_ENV"):
    """What is wrong with a run's options, read with strings and comments blanked. `env`:
    the environment an openspec run has to pass"""
    problems = []
    keys = re.findall(r"(?<![\w$.])(\w+)\s*(?=[:,}])", init)
    if keys.count("timeoutMs") != 1:
        problems.append(f"{command} runs without one timeoutMs" if "timeoutMs" not in keys else f"{command} gives timeoutMs more than once")
    elif re.search(r"\btimeoutMs\s*:\s*(?:undefined|null|0+|-[\w.]*|Infinity)\s*[,}]", init):
        problems.append(f"{command} runs with a timeoutMs that sets no limit")
    if command.startswith("openspec"):
        if keys.count("env") != 1 or not re.search(rf"\benv\s*:\s*{env}\s*[,}}]", init):
            problems.append(f"{command} runs without env: OPENSPEC_ENV, once")
    if re.search(r"\.\.\.", init):
        problems.append(f"{command} spreads its options: what it passes cannot be read")
    return problems


def not_read(relative):
    """Whether a path, relative to the plugin's folder, lies in a folder this check does
    not read"""
    parts = pathlib.PurePath(relative).parts
    return any(parts[: len(top)] == top for top in NOT_READ_AT_TOP) or any(p in NOT_READ_ANYWHERE for p in parts[:-1])


def sources(root):
    """The plugin's code, sorted: every source file under `root` but those in NOT_READ's
    folders and the test files"""
    root, found = pathlib.Path(root), []
    for folder, subfolders, names in os.walk(root):
        here = pathlib.Path(folder).relative_to(root)
        subfolders[:] = sorted(d for d in subfolders if not not_read(here / d / "x"))
        found += [root / here / f for f in names if pathlib.PurePath(f).suffix in SOURCE_SUFFIXES and ".test." not in f]
    return sorted(found)


def is_test_path(path):
    """A test file's name, whatever its case: on a file system that ignores case,
    `./net.TEST` loads net.test.ts"""
    return re.search(r"\.test(?:\.|$)", path, re.IGNORECASE) is not None


def module_problems(root, files):
    """What is wrong with the modules hooks/hooks.json loads: each must be one of the files
    this check reads"""
    path = pathlib.Path(root, HOOKS_JSON)
    if not path.is_file():
        return []
    try:
        modules = json.loads(path.read_text()).get("modules")
    except (ValueError, AttributeError):
        modules = None
    if not isinstance(modules, list) or not all(isinstance(m, str) for m in modules):
        return [f"{HOOKS_JSON}: its modules cannot be read: a list of paths expected"]
    problems, read = [], {f.resolve() for f in files}
    for module in modules:
        # Read decoded, as JSON gives it: `\u0065` is an e
        if is_test_path(module):
            problems.append(f"{HOOKS_JSON}: loads a test file, which this check does not read: {module}")
        elif (path.parent / module).resolve() not in read:
            problems.append(f"{HOOKS_JSON}: loads a file this check does not read: {module}")
    return problems


def check(root):
    problems, runs = [], 0
    downloads = []  # where a run lets git download
    files = sources(root)
    problems += module_problems(root, files)
    for file in files:
        text = file.read_text()
        code, bare = blanked(text, file.suffix in JSX_SUFFIXES)
        name = file.relative_to(root)
        line = lambda at: bare.count("\n", 0, at) + 1  # noqa: E731
        # A test file is not read: imported by the mod's own code, its runs would go unseen.
        # Read on the code with comments blanked and strings kept, `from`, `import(` and
        # `require(` alike
        for m in re.finditer(r"(?:\bfrom|\bimport|\brequire)\s*\(?\s*['\"`]([^'\"`]*)['\"`]", code):
            if is_test_path(m.group(1)):
                problems.append(f"{name}:{line(m.start())}: imports a test file, which this check does not read: {m.group(1)}")
            elif not m.group(1).startswith(".") and m.group(1) not in PACKAGES_ALLOWED:
                problems.append(f"{name}:{line(m.start())}: imports a package, or a file by an absolute path: its code goes unread here, only the plugin's own files and claude-code are: {m.group(1)}")
            # A file of a folder this check does not read, or outside the plugin: what it
            # runs goes unread
            elif m.group(1).startswith("."):
                target = pathlib.Path(os.path.normpath(file.parent / m.group(1)))
                if not target.is_relative_to(pathlib.Path(os.path.normpath(root))) or not_read(target.relative_to(os.path.normpath(root))):
                    problems.append(f"{name}:{line(m.start())}: imports a file this check does not read: {m.group(1)}")
        # A path written with an escape (`\u0065`, `\x65`, a line continuation) is read here
        # as written, but loaded as decoded: `./net.t\u0065st` is a test file. Refused, so the
        # path this check reads is always the one loaded
        for m in re.finditer(r"(?:\bfrom|\bimport)\s*\(?\s*(['\"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1", code):
            if "\\" in m.group(2):
                problems.append(f"{name}:{line(m.start())}: writes a module's path with an escape: the path read is not the one loaded")
        # A module loaded at run time from a path the source does not write out could be a
        # test file, or anything: refused, as a command built at run time is. Every `require`,
        # bare or reached through an object (`module.require`), must be called at once on a
        # path written out: one kept in a variable could be called with any path. Found on
        # the code with strings blanked, so a word in a message is no load
        for m in re.finditer(r"(?<![\w$])(?:import(?=\s*\()|require\b)", bare):
            argument = re.match(r"\s*\(\s*(['\"])([^'\"`$\\]*)\1\s*\)", code[m.end():])
            if not argument:
                problems.append(f"{name}:{line(m.start())}: loads a module from a path not written out: what it runs goes unread")
        # A require made at run time loads whatever path it is given later
        for m in re.finditer(r"(?<![\w$])createRequire\b", bare):
            problems.append(f"{name}:{line(m.start())}: loads a module from a path not written out: what it runs goes unread")
        # An escape outside strings, comments and regular expressions is an identifier's
        # (`$.\u0070rocess.run(`): the name it spells is not the one read here
        for m in re.finditer(r"\\u", bare):
            problems.append(f"{name}:{line(m.start())}: a \\u escape outside a string: a name written with an escape hides what it names")
        allowed_at = set()
        for m in re.finditer(r"\$\.process\s*\.\s*run\s*\(", bare):
            runs += 1
            where = f"{name}:{line(m.start())}"
            allowed_at.add(m.start() + 2)  # where its `process` stands
            call_end = closing(bare, m.end() - 1, "(", ")")
            if call_end < 0:
                problems.append(f"{where}: $.process.run( never closed")
                continue
            at = m.end()
            while at < call_end and bare[at].isspace():
                at += 1
            if bare[at] != "[":
                problems.append(f"{where}: the command is not written out as an array")
                continue
            end = closing(bare, at, "[", "]")
            command = words(code[at + 1 : end - 1]) if 0 < end <= call_end else None
            if command is None or command not in ALLOWED:
                shown = " ".join(code[at : end if end > 0 else at + 60].split())
                problems.append(f"{where}: command not on the list: {shown}")
                continue
            # The options, an object written out in the call: none, or a variable (`opts`),
            # and what the run passes cannot be read
            options = bare[end:call_end]
            shape = re.match(r"\s*,\s*\{", options)
            object_end = closing(bare, end + shape.end() - 1, "{", "}") if shape else -1
            # Nothing after the object but the call's own end (a trailing comma allowed)
            if object_end < 0 or not re.fullmatch(r"[\s,]*\)", bare[object_end:call_end]):
                problems.append(f"{where}: {' '.join(command[:2])} runs without its options written out as an object")
                continue
            env = "OPENSPEC_ENV"
            if command == MAY_DOWNLOAD and re.search(r"\benv\s*:\s*OPENSPEC_ENV_DOWNLOADS\b", options):
                env = "OPENSPEC_ENV_DOWNLOADS"
                downloads.append(where)
                if len(downloads) > 1:
                    problems.append(f"{where}: a second run that lets git download, after {downloads[0]}")
            for problem in init_problems(options, " ".join(command[:2]), env):
                problems.append(f"{where}: {problem}")
        # Any other `process` in the code: $ under another name, destructured, optional
        # chaining, $.process kept aside or another of its calls. Its calls would go unseen
        for m in re.finditer(r"\bprocess\b", bare):
            if m.start() not in allowed_at:
                problems.append(f"{name}:{line(m.start())}: process reached other than as $.process.run(: its calls unseen")
        # $ read by a computed key ($['process'], $?.[k]): what it reaches cannot be read
        for m in re.finditer(r"\$\s*(?:\?\.)?\s*\[", bare):
            problems.append(f"{name}:{line(m.start())}: $ read by a computed key: what it reaches unseen")
        # The same rules on the raw text, line by line, with no scan to trust: a call or a
        # `process` the scan took for a string (a template it misread, an apostrophe in a
        # .tsx's text) is still found. Only lines that are comments and nothing else are
        # passed over; a `process` in a string or after code on its line fails, to be safe
        comments = comment_lines(text, code, file.suffix not in NO_JSX_SUFFIXES)
        raw_line = lambda at: text.count("\n", 0, at) + 1  # noqa: E731
        # Call by call, at its exact place: every raw `$.process.run(` outside a comment
        # line must be one the scan checked. A call hidden on the line of a checked one, or
        # anywhere else, is found whatever the counts
        checked = {at - 2 for at in allowed_at}  # where each checked call's `$` stands
        for m in re.finditer(r"\$\.process\s*\.\s*run\s*\(", text):
            if raw_line(m.start()) not in comments and m.start() not in checked:
                problems.append(f"{name}:{raw_line(m.start())}: $.process.run( inside a string, a template or text: not checked")
        for m in re.finditer(r"\bprocess\b", text):
            if raw_line(m.start()) in comments:
                continue
            if not re.match(r"\s*\.\s*run\s*\(", text[m.end():]) or not re.search(r"\$\.$", text[: m.start()]):
                problems.append(f"{name}:{raw_line(m.start())}: the word process outside a comment line, other than in $.process.run(")
        # An escape spelling a letter, a digit, `_` or `$` (`\u0070`, `\u{24}`), outside a
        # comment line: in a name it hides what it names, should the scan take it for a
        # string's. In a string it has no use: write the character
        for m in re.finditer(r"\\u(?:00([0-7][0-9a-fA-F])|\{0*([0-7]?[0-9a-fA-F])\})", text):
            if raw_line(m.start()) not in comments and re.fullmatch(r"[\w$]", chr(int(m.group(1) or m.group(2), 16)), re.ASCII):
                problems.append(f"{name}:{raw_line(m.start())}: a \\u escape spelling a plain character, outside a comment line: write the character")
    return problems, runs, len(files)


if __name__ == "__main__":
    # The plugin's folder, this file's parent's, wherever the check is run from
    problems, runs, files = check(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent)
    if problems:
        sys.exit("commands check failed:\n  " + "\n  ".join(problems))
    if runs == 0:
        sys.exit("commands check failed: no $.process.run found, the check reads nothing")
    print(f"commands check: {runs} commands in {files} files, all on the list")
