import { describe, expect, it } from "@jest/globals";
import * as path from "node:path";
import { _APP_VERSION } from "readium-desktop/preprocessor-directives";
import { parseCliArgs } from "readium-desktop/main/cli/parse-args";

const packagedArgs = (...args: string[]) => ["/opt/thorium/thorium", ...args];

const expectedMainHelp = `Thorium <cmd> [args]

Commands:
  Thorium opds <title> <url>  import opds feed
  Thorium import <path>       import epub or lcpl file
  Thorium read <title>        searches already-imported publications with the
                              provided TITLE, and opens the reader with the
                              first match
  Thorium [path..]            import and read an epub or lcpl file. Can also be
                              used to provision and activate a custom profile
                              extension                                [default]
  Thorium completion          generate completion script

Positionals:
  path  path of your publication, it can be an absolute, relative path  [string]

Options:
  --version          Show version number                               [boolean]
  --shared-computer  force shared computer mode for this session       [boolean]
  --help             Show help                                         [boolean]
`;

const expectedOpdsHelp = `Thorium opds <title> <url>

import opds feed

Positionals:
  title     title opds feed                                  [string] [required]
  url       url opds feed                                    [string] [required]
  favorite  favorite opds feed                                         [boolean]

Options:
  --version          Show version number                               [boolean]
  --shared-computer  force shared computer mode for this session       [boolean]
  --help             Show help                                         [boolean]
`;

const expectedImportHelp = `Thorium import <path>

import epub or lcpl file

Positionals:
  path  absolute, relative or globbing path                  [string] [required]

Options:
  --version          Show version number                               [boolean]
  --shared-computer  force shared computer mode for this session       [boolean]
  --help             Show help                                         [boolean]

Examples:
  import  "./myPath/**/*.epub"
  import  "/*.epub"
  import  "myPublication.epub"
`;

const expectedReadHelp = `Thorium read <title>

searches already-imported publications with the provided TITLE, and opens the
reader with the first match

Positionals:
  title  title of your publication                           [string] [required]

Options:
  --version          Show version number                               [boolean]
  --shared-computer  force shared computer mode for this session       [boolean]
  --help             Show help                                         [boolean]
`;

const expectedCompletionScript = `###-begin-Thorium-completions-###
#
# yargs command completion script
#
# Installation: Thorium completion >> ~/.bashrc
#    or Thorium completion >> ~/.bash_profile on OSX.
#
_Thorium_yargs_completions()
{
    local cur_word args type_list

    cur_word="\${COMP_WORDS[COMP_CWORD]}"
    args=("\${COMP_WORDS[@]}")

    # ask yargs to generate completions.
    # see https://stackoverflow.com/a/40944195/7080036 for the spaces-handling awk
    mapfile -t type_list < <(Thorium --get-yargs-completions "\${args[@]}")
    mapfile -t COMPREPLY < <(compgen -W "$( printf '%q ' "\${type_list[@]}" )" -- "\${cur_word}" |
        awk '/ / { print "\\""$0"\\"" } /^[^ ]+$/ { print $0 }')

    # if no match was found, fall back to filename completion
    if [ \${#COMPREPLY[@]} -eq 0 ]; then
      COMPREPLY=()
    fi

    return 0
}
complete -o bashdefault -o default -F _Thorium_yargs_completions Thorium
###-end-Thorium-completions-###

`;

describe("parseCliArgs", () => {
    it("parses the default command with no arguments", () => {
        expect(parseCliArgs(packagedArgs(), { isPackaged: true })).toEqual({
            kind: "default",
            paths: [],
            sharedComputer: false,
        });
    });

    it("keeps one or multiple paths, including URLs, globs, spaces, and command-like names", () => {
        const paths = [
            "https://example.org/book.epub",
            "opds://example.org/feed",
            "./myPath/**/*.epub",
            "my book.epub",
            "opds.epub",
        ];
        expect(parseCliArgs(packagedArgs(...paths), { isPackaged: true })).toEqual({
            kind: "default",
            paths,
            sharedComputer: false,
        });
    });

    it("treats command matching as exact and case-sensitive on the first positional", () => {
        expect(parseCliArgs(packagedArgs("OPDS", "title", "url"), { isPackaged: true })).toEqual({
            kind: "default",
            paths: ["OPDS", "title", "url"],
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("foo", "opds", "title", "url"), { isPackaged: true })).toEqual({
            kind: "default",
            paths: ["foo", "opds", "title", "url"],
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("Read", "title"), { isPackaged: true })).toEqual({
            kind: "default",
            paths: ["Read", "title"],
            sharedComputer: false,
        });
    });

    it("parses the opds command and ignores extra positionals and favorite", () => {
        expect(parseCliArgs(packagedArgs("opds", "title", "url"), { isPackaged: true })).toEqual({
            kind: "opds",
            title: "title",
            url: "url",
            favorite: undefined,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("opds", "title", "url", "favorite", "extra"), { isPackaged: true })).toEqual({
            kind: "opds",
            title: "title",
            url: "url",
            favorite: undefined,
            sharedComputer: false,
        });
    });

    it.each([
        [["opds"], "Not enough non-option arguments: got 0, need at least 2"],
        [["opds", "title"], "Not enough non-option arguments: got 1, need at least 2"],
        [["import"], "Not enough non-option arguments: got 0, need at least 1"],
        [["read"], "Not enough non-option arguments: got 0, need at least 1"],
    ])("returns the yargs-compatible missing argument error for %j", (args, message) => {
        expect(parseCliArgs(packagedArgs(...args), { isPackaged: true })).toEqual({
            kind: "error",
            message,
            sharedComputer: false,
        });
    });

    it("keeps the shared-computer flag on missing argument errors", () => {
        expect(parseCliArgs(packagedArgs("opds", "--shared-computer", "title"), { isPackaged: true })).toEqual({
            kind: "error",
            message: "Not enough non-option arguments: got 1, need at least 2",
            sharedComputer: true,
        });
    });

    it("parses the import command, resolving its path and ignoring extra positionals", () => {
        expect(parseCliArgs(packagedArgs("import", "./myPath/**/*.epub", "extra"), { isPackaged: true })).toEqual({
            kind: "import",
            path: path.resolve("./myPath/**/*.epub"),
            sharedComputer: false,
        });
    });

    it("parses the read command and ignores extra positionals", () => {
        expect(parseCliArgs(packagedArgs("read", "my title", "extra"), { isPackaged: true })).toEqual({
            kind: "read",
            title: "my title",
            sharedComputer: false,
        });
    });

    it("filters unknown options, terminator, and single-dash tokens without consuming positionals", () => {
        expect(parseCliArgs(
            packagedArgs("--unknown", "book.epub", "-x", "--foo=bar", "-", "--", "other.epub"),
            { isPackaged: true },
        )).toEqual({
            kind: "default",
            paths: ["book.epub", "other.epub"],
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("--foo=bar", "book.epub"), { isPackaged: true })).toEqual({
            kind: "default",
            paths: ["book.epub"],
            sharedComputer: false,
        });
    });

    it("accepts known options before and after positionals", () => {
        expect(parseCliArgs(
            packagedArgs("book.epub", "--shared-computer", "other.epub", "--no-shared-computer", "--shared-computer"),
            { isPackaged: true },
        )).toEqual({
            kind: "default",
            paths: ["book.epub", "other.epub"],
            sharedComputer: true,
        });
    });

    it.each([
        [["--shared-computer"], true],
        [["--no-shared-computer"], false],
        [["--shared-computer=true"], true],
        [["--shared-computer=false"], false],
        [["--shared-computer=foo"], false],
        [["--shared-computer=1"], false],
        [["--shared-computer=TRUE"], false],
        [["--shared-computer="], false],
    ])("parses shared-computer flag %j as %s", (flag, sharedComputer) => {
        expect(parseCliArgs(packagedArgs(...flag, "opds", "title", "url"), { isPackaged: true })).toEqual({
            kind: "opds",
            title: "title",
            url: "url",
            favorite: undefined,
            sharedComputer,
        });
    });

    it.each([
        [["--shared-computer", "true"], true],
        [["--shared-computer", "false"], false],
    ])("consumes a boolean literal following %j", (flag, sharedComputer) => {
        expect(parseCliArgs(packagedArgs(...flag, "book.epub"), { isPackaged: true })).toEqual({
            kind: "default",
            paths: ["book.epub"],
            sharedComputer,
        });
    });

    it("slices the executable prefix for packaged, development Electron, and non-Electron paths", () => {
        expect(parseCliArgs(["/opt/thorium/thorium", "book.epub"], { isPackaged: true })).toEqual({
            kind: "default",
            paths: ["book.epub"],
            sharedComputer: false,
        });
        expect(parseCliArgs([path.join("node_modules", "electron", "electron"), ".", "book.epub"], { isPackaged: false })).toEqual({
            kind: "default",
            paths: ["book.epub"],
            sharedComputer: false,
        });
        expect(parseCliArgs([path.join("apps", "ELECTRON.EXE"), ".", "book.epub"], { isPackaged: false })).toEqual({
            kind: "default",
            paths: ["book.epub"],
            sharedComputer: false,
        });
        expect(parseCliArgs(["/usr/bin/thorium-dev", ".", "book.epub"], { isPackaged: false })).toEqual({
            kind: "default",
            paths: [".", "book.epub"],
            sharedComputer: false,
        });
        expect(parseCliArgs([path.join("bin", "electron"), "book.epub"], { isPackaged: true })).toEqual({
            kind: "default",
            paths: ["book.epub"],
            sharedComputer: false,
        });
    });

    it("formats the main help output", () => {
        expect(parseCliArgs(packagedArgs("--help"), { isPackaged: true })).toEqual({
            kind: "help",
            output: expectedMainHelp,
            sharedComputer: false,
        });
    });

    it("formats command help when a command is present before or after help", () => {
        expect(parseCliArgs(packagedArgs("--help", "opds", "title", "url"), { isPackaged: true })).toEqual({
            kind: "help",
            output: expectedOpdsHelp,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("opds", "--help"), { isPackaged: true })).toEqual({
            kind: "help",
            output: expectedOpdsHelp,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("--help", "import", "x"), { isPackaged: true })).toEqual({
            kind: "help",
            output: expectedImportHelp,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("--help", "read", "x"), { isPackaged: true })).toEqual({
            kind: "help",
            output: expectedReadHelp,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("--help", "foo"), { isPackaged: true })).toEqual({
            kind: "help",
            output: expectedMainHelp,
            sharedComputer: false,
        });
    });

    it("formats the version and gives help precedence over version", () => {
        expect(parseCliArgs(packagedArgs("--version"), { isPackaged: true })).toEqual({
            kind: "version",
            output: `${_APP_VERSION}\n`,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("opds", "title", "--version"), { isPackaged: true })).toEqual({
            kind: "version",
            output: `${_APP_VERSION}\n`,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("--version", "--help"), { isPackaged: true })).toEqual({
            kind: "help",
            output: expectedMainHelp,
            sharedComputer: false,
        });
    });

    it("preserves the yargs completion script command and its precedence", () => {
        expect(parseCliArgs(packagedArgs("completion"), { isPackaged: true })).toEqual({
            kind: "completion",
            output: expectedCompletionScript,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("book.epub", "completion"), { isPackaged: true })).toEqual({
            kind: "completion",
            output: expectedCompletionScript,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("completion", "--version"), { isPackaged: true })).toEqual({
            kind: "completion",
            output: expectedCompletionScript,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("completion", "--help"), { isPackaged: true })).toEqual({
            kind: "help",
            output: expectedMainHelp,
            sharedComputer: false,
        });
        expect(parseCliArgs(packagedArgs("read", "completion"), { isPackaged: true })).toEqual({
            kind: "read",
            title: "completion",
            sharedComputer: false,
        });
    });
});
