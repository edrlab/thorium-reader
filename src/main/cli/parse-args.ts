// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as path from "node:path";
import { parseArgs } from "node:util";
import { _APP_NAME, _APP_VERSION } from "readium-desktop/preprocessor-directives";
import {
    isSharedComputerCliSwitch,
    SHARED_COMPUTER_CLI_NEGATED_SWITCH,
    SHARED_COMPUTER_CLI_OPTION,
    SHARED_COMPUTER_CLI_SWITCH,
} from "./options";

export type CliParseResult =
    | { kind: "help"; output: string; sharedComputer: boolean }
    | { kind: "version"; output: string; sharedComputer: boolean }
    | { kind: "completion"; output: string; sharedComputer: boolean }
    | { kind: "error"; message: string; sharedComputer: boolean }
    | { kind: "opds"; title: string; url: string; favorite: undefined; sharedComputer: boolean }
    | { kind: "import"; path: string; sharedComputer: boolean }
    | { kind: "read"; title: string; sharedComputer: boolean }
    | { kind: "default"; paths: string[]; sharedComputer: boolean };

export interface ParseCliArgsOptions {
    isPackaged?: boolean;
}

const knownOption = (str: string) =>
    [
        "--help",
        "--version",
    ].includes(str) || isSharedComputerCliSwitch(str);

const isElectronRunnerArg = (arg: string | undefined) =>
    !!arg && path.basename(arg).toLowerCase().replace(/\.exe$/, "") === "electron";

const normalizeSharedComputerArgs = (args: readonly string[]): string[] => {
    const normalized: string[] = [];
    const equalsPrefix = `${SHARED_COMPUTER_CLI_SWITCH}=`;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === SHARED_COMPUTER_CLI_SWITCH) {
            const next = args[i + 1];
            if (next === "true" || next === "false") {
                normalized.push(next === "true" ? SHARED_COMPUTER_CLI_SWITCH : SHARED_COMPUTER_CLI_NEGATED_SWITCH);
                i++;
            } else {
                normalized.push(SHARED_COMPUTER_CLI_SWITCH);
            }
        } else if (arg.startsWith(equalsPrefix)) {
            const value = arg.slice(equalsPrefix.length);
            normalized.push(value === "true" ? SHARED_COMPUTER_CLI_SWITCH : SHARED_COMPUTER_CLI_NEGATED_SWITCH);
        } else {
            normalized.push(arg);
        }
    }
    return normalized;
};

const optionsHelp = [
    "Options:",
    "  --version          Show version number                               [boolean]",
    "  --shared-computer  force shared computer mode for this session       [boolean]",
    "  --help             Show help                                         [boolean]",
].join("\n");

const formatCompletionScript = () => `###-begin-${_APP_NAME}-completions-###
#
# yargs command completion script
#
# Installation: ${_APP_NAME} completion >> ~/.bashrc
#    or ${_APP_NAME} completion >> ~/.bash_profile on OSX.
#
_${_APP_NAME}_yargs_completions()
{
    local cur_word args type_list

    cur_word="\${COMP_WORDS[COMP_CWORD]}"
    args=("\${COMP_WORDS[@]}")

    # ask yargs to generate completions.
    # see https://stackoverflow.com/a/40944195/7080036 for the spaces-handling awk
    mapfile -t type_list < <(${_APP_NAME} --get-yargs-completions "\${args[@]}")
    mapfile -t COMPREPLY < <(compgen -W "$( printf '%q ' "\${type_list[@]}" )" -- "\${cur_word}" |
        awk '/ / { print "\\""$0"\\"" } /^[^ ]+$/ { print $0 }')

    # if no match was found, fall back to filename completion
    if [ \${#COMPREPLY[@]} -eq 0 ]; then
      COMPREPLY=()
    fi

    return 0
}
complete -o bashdefault -o default -F _${_APP_NAME}_yargs_completions ${_APP_NAME}
###-end-${_APP_NAME}-completions-###

`;

const formatHelp = (command: string | undefined): string => {
    if (command === "opds") {
        return [
            `${_APP_NAME} opds <title> <url>`,
            "",
            "import opds feed",
            "",
            "Positionals:",
            "  title     title opds feed                                  [string] [required]",
            "  url       url opds feed                                    [string] [required]",
            "  favorite  favorite opds feed                                         [boolean]",
            "",
            optionsHelp,
            "",
        ].join("\n");
    }
    if (command === "import") {
        return [
            `${_APP_NAME} import <path>`,
            "",
            "import epub or lcpl file",
            "",
            "Positionals:",
            "  path  absolute, relative or globbing path                  [string] [required]",
            "",
            optionsHelp,
            "",
            "Examples:",
            "  import  \"./myPath/**/*.epub\"",
            "  import  \"/*.epub\"",
            "  import  \"myPublication.epub\"",
            "",
        ].join("\n");
    }
    if (command === "read") {
        return [
            `${_APP_NAME} read <title>`,
            "",
            "searches already-imported publications with the provided TITLE, and opens the",
            "reader with the first match",
            "",
            "Positionals:",
            "  title  title of your publication                           [string] [required]",
            "",
            optionsHelp,
            "",
        ].join("\n");
    }
    return [
        `${_APP_NAME} <cmd> [args]`,
        "",
        "Commands:",
        `  ${_APP_NAME} opds <title> <url>  import opds feed`,
        `  ${_APP_NAME} import <path>       import epub or lcpl file`,
        `  ${_APP_NAME} read <title>        searches already-imported publications with the`,
        "                              provided TITLE, and opens the reader with the",
        "                              first match",
        `  ${_APP_NAME} [path..]            import and read an epub or lcpl file. Can also be`,
        "                              used to provision and activate a custom profile",
        "                              extension                                [default]",
        `  ${_APP_NAME} completion          generate completion script`,
        "",
        "Positionals:",
        "  path  path of your publication, it can be an absolute, relative path  [string]",
        "",
        optionsHelp,
        "",
    ].join("\n");
};

export function parseCliArgs(
    processArgv: readonly string[],
    options: ParseCliArgsOptions = {},
): CliParseResult {
    const isPackaged = options.isPackaged ?? __TH__IS_PACKAGED__;
    const args = processArgv
        .filter((arg) => knownOption(arg) || !arg.startsWith("-"))
        .slice(!isPackaged && isElectronRunnerArg(processArgv[0]) ? 2 : 1);

    let values: Record<string, boolean | string | undefined>;
    let positionals: string[];
    try {
        const parsed = parseArgs({
            args: normalizeSharedComputerArgs(args),
            options: {
                [SHARED_COMPUTER_CLI_OPTION]: { type: "boolean" },
                help: { type: "boolean" },
                version: { type: "boolean" },
            },
            allowPositionals: true,
            strict: true,
            allowNegative: true,
        });
        values = parsed.values as Record<string, boolean | string | undefined>;
        positionals = parsed.positionals;
    } catch (error) {
        return {
            kind: "error",
            message: error instanceof Error ? error.message : String(error),
            sharedComputer: false,
        };
    }

    const sharedComputer = values[SHARED_COMPUTER_CLI_OPTION] === true;
    const command = positionals[0];

    if (values.help === true) {
        return { kind: "help", output: formatHelp(command), sharedComputer };
    }
    if (command !== "opds" && command !== "import" && command !== "read" && positionals.includes("completion")) {
        return { kind: "completion", output: formatCompletionScript(), sharedComputer };
    }
    if (values.version === true) {
        return { kind: "version", output: `${_APP_VERSION}\n`, sharedComputer };
    }

    switch (command) {
        case "opds": {
            const commandArgs = positionals.slice(1);
            if (commandArgs.length < 2) {
                return {
                    kind: "error",
                    message: `Not enough non-option arguments: got ${commandArgs.length}, need at least 2`,
                    sharedComputer,
                };
            }
            const [title, url] = commandArgs;
            // yargs only declared the optional favorite positional in the builder,
            // not in the command signature, so it has always remained undefined.
            return { kind: "opds", title, url, favorite: undefined, sharedComputer };
        }
        case "import": {
            const commandArgs = positionals.slice(1);
            if (commandArgs.length < 1) {
                return {
                    kind: "error",
                    message: `Not enough non-option arguments: got ${commandArgs.length}, need at least 1`,
                    sharedComputer,
                };
            }
            return { kind: "import", path: path.resolve(commandArgs[0]), sharedComputer };
        }
        case "read": {
            const commandArgs = positionals.slice(1);
            if (commandArgs.length < 1) {
                return {
                    kind: "error",
                    message: `Not enough non-option arguments: got ${commandArgs.length}, need at least 1`,
                    sharedComputer,
                };
            }
            return { kind: "read", title: commandArgs[0], sharedComputer };
        }
        default:
            return { kind: "default", paths: positionals, sharedComputer };
    }
}
