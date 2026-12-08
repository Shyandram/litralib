import test from "node:test";
import assert from "node:assert/strict";
import { readCloneLine, reasonText, skippedLines, SKIP_REASONS } from "../public/writing-import.js";

const ID = "0123456789abcdef01234567", REMOTE = "https://git.overleaf.com/" + ID;
const read = (text, name = "", branch = "") => assert.deepEqual(readCloneLine(text), { remote: REMOTE, name, branch }, JSON.stringify(text));
const refused = (text) => assert.equal(readCloneLine(text), null, JSON.stringify(text));

test("a bare Overleaf address in each accepted form becomes the git address", () => {
  read(`https://www.overleaf.com/project/${ID}`);
  read(`https://www.overleaf.com/project/${ID}/`);
  read(`https://git.overleaf.com/${ID}`);
  read(`https://git.overleaf.com/${ID}/`);
  read(`https://git@git.overleaf.com/${ID}`);
  read(`https://ana.lee@www.overleaf.com/project/${ID}`);
  read(`  https://GIT.Overleaf.COM/${ID.toUpperCase()}  \n`, "", "", "case and the edges do not matter; the id is lowercased");
});

test("the git clone line from Overleaf's Git menu, with its options and folder name", () => {
  read(`git clone https://git@git.overleaf.com/${ID}`);
  read(`git clone https://git@git.overleaf.com/${ID} "My paper"`, "My paper");
  read(`git clone https://git@git.overleaf.com/${ID} 'My paper'`, "My paper");
  read(`git clone https://git.overleaf.com/${ID} my-paper`, "my-paper");
  read(`git clone https://git.overleaf.com/${ID} "  Spaced   name  "`, "Spaced   name");
  read(`git clone https://git.overleaf.com/${ID} ""`, "");
  read(`git clone https://git.overleaf.com/${ID} "Price $5 & more; ok"`, "Price $5 & more; ok", "", "inside quotes the folder name is only text");
  read(`git clone https://www.overleaf.com/project/${ID}/ Draft`, "Draft");
  read(`git clone -b main https://git@git.overleaf.com/${ID}`, "", "main");
  read(`git clone --branch draft/v2 https://git@git.overleaf.com/${ID} "E3 IE"`, "E3 IE", "draft/v2");
  read(`git clone --branch=main https://git@git.overleaf.com/${ID}`, "", "main");
  read(`git clone -b "release-1.0" https://git@git.overleaf.com/${ID}`, "", "release-1.0");
  read(`git clone --quiet --single-branch -q https://git@git.overleaf.com/${ID}`);
  read(`git clone -q -b main --single-branch https://git@git.overleaf.com/${ID} 'Thesis'`, "Thesis", "main");
  read(`git clone --verbose --progress --no-tags --no-single-branch -v https://git@git.overleaf.com/${ID}`);
  read(`git   clone\thttps://git@git.overleaf.com/${ID}    paper`, "paper");
  read(`git clone "https://git@git.overleaf.com/${ID}"`);
  read(`git clone https://git@git.overleaf.com/${ID} "${"n".repeat(200)}"`, "n".repeat(150), "", "the name is cut to 150 characters");
});

test("anything else in the line is refused: other commands, shell syntax, values, more arguments, other hosts", () => {
  for (const value of [undefined, null, 5, {}, "", "   ", "hello", ID, `git clone`, `git clone ${ID}`]) refused(value);
  // Other hosts and look-alikes.
  for (const text of [
    "https://github.com/ana/paper", "git clone https://github.com/ana/paper", "git@github.com:ana/paper.git",
    `http://git.overleaf.com/${ID}`, `https://git.overleaf.com/${ID}.git`, `https://evil.example/git.overleaf.com/${ID}`, `https://git.overleaf.com.evil.example/${ID}`,
    `https://ana:secret@git.overleaf.com/${ID}`, `https://git.overleaf.com/${ID.slice(1)}`, `https://git.overleaf.com/${ID}0`, `https://www.overleaf.com/read/${ID}`,
    `https://git.overleaf.com/${ID}?x=1`, `https://git.overleaf.com/${ID}#x`, `https://overleaf.com/project/${ID}`, `ssh://git@git.overleaf.com/${ID}`,
  ]) refused(text);
  const url = `https://git@git.overleaf.com/${ID}`;
  for (const text of [
    `git pull ${url}`, `git fetch ${url}`, `sudo git clone ${url}`, `Git clone ${url}`, `"git" clone ${url}`, `git "clone" ${url}`, `cd x; git clone ${url}`,
    `git clone ${url}; rm -rf ~`, `git clone ${url} && cd paper`, `git clone ${url}&`, `git clone ${url} | sh`, `git clone ${url} $(whoami)`, `git clone ${url} \`id\``,
    `git clone ${url} > out`, `git clone ${url} < in`, `git clone ${url} $HOME`, `git clone ${url} a\\ b`, `git clone ${url} a(b)`, `git clone ${url} *`, `git clone ${url} ~`,
    `git clone ${url} a b`, `git clone ${url} "My paper" extra`,
    `git clone --depth 1 ${url}`, `git clone --depth=1 ${url}`, `git clone -c core.sshCommand=x ${url}`, `git clone --config=x=y ${url}`, `git clone --upload-pack=x ${url}`,
    `git clone --template=x ${url}`, `git clone --recurse-submodules ${url}`, `git clone -- ${url}`, `git clone --bare ${url}`, `git clone -x ${url}`,
    `git clone -b ${url}`, `git clone -b`, `git clone --branch= ${url}`, `git clone -b ..bad ${url}`, `git clone -b -x ${url}`, `git clone -b main -b dev ${url}`,
    `git clone -b "a b" ${url}`, `git clone -b 'x;y' ${url}`, `git clone --branch=a..b ${url}`, `git clone -b main. ${url}`, `git clone -b main.lock ${url}`,
    `git clone ${url} --quiet`, `git clone ${url} -q`, `git clone ${url} "unterminated`, `git clone ${url} 'unterminated`, `git clone ${url} "a"b`, `git clone ${url} a"b"`,
    `git clone ${url}\nrm -rf ~`, `git clone ${url} "line\nbreak"`, `git clone ${url} "nul\u0000"`, `git clone ${url} ${"x".repeat(2100)}`,
  ]) refused(text);
});

test("files Writer could not bring in are listed in plain words, with how many more", () => {
  assert.deepEqual(SKIP_REASONS, ["link", "submodule", "too large", "too many files", "name", "not written"]);
  assert.equal(reasonText("too large"), "too large for Writer");
  assert.equal(reasonText("link"), "a symbolic link");
  assert.equal(reasonText("other"), "not supported in Writer");
  assert.equal(reasonText("__proto__"), "not supported in Writer");
  assert.deepEqual(skippedLines([{ path: "figs/big.pdf", reason: "too large" }, { path: "lib", reason: "submodule" }], 0), ["figs/big.pdf (too large for Writer)", "lib (a submodule)"]);
  assert.deepEqual(skippedLines([{ path: "a", reason: "name" }], 3), ["a (a name Writer cannot use)", "...and 3 more"]);
  assert.deepEqual(skippedLines(undefined, "x"), []);
});

// The case table Writer pins too (integrations/overleaf/tests/git-clone-line.test.mjs in the Writer worktree), copied
// verbatim: Writer's server, Writer's dialogs and this page must read every line alike. Change both copies together.
const url = `https://git@git.overleaf.com/${ID}`
// [text, name, branch]
const ACCEPTED = [
  [`https://www.overleaf.com/project/${ID}`], [`https://www.overleaf.com/project/${ID}/`], [`https://git.overleaf.com/${ID}`], [`https://git.overleaf.com/${ID}/`],
  [`https://git@git.overleaf.com/${ID}`], [`https://ana.lee@www.overleaf.com/project/${ID}`], [`  https://GIT.Overleaf.COM/${ID.toUpperCase()}  \n`],
  [`git clone https://git@git.overleaf.com/${ID}`], [`git clone https://git@git.overleaf.com/${ID} "My paper"`, 'My paper'], [`git clone https://git@git.overleaf.com/${ID} 'My paper'`, 'My paper'],
  [`git clone https://git.overleaf.com/${ID} my-paper`, 'my-paper'], [`git clone https://git.overleaf.com/${ID} "  Spaced   name  "`, 'Spaced   name'], [`git clone https://git.overleaf.com/${ID} ""`, ''],
  [`git clone https://git.overleaf.com/${ID} "Price $5 & more; ok"`, 'Price $5 & more; ok'], [`git clone https://www.overleaf.com/project/${ID}/ Draft`, 'Draft'],
  [`git clone -b main https://git@git.overleaf.com/${ID}`, '', 'main'], [`git clone --branch draft/v2 https://git@git.overleaf.com/${ID} "E3 IE"`, 'E3 IE', 'draft/v2'],
  [`git clone --branch=main https://git@git.overleaf.com/${ID}`, '', 'main'], [`git clone -b "release-1.0" https://git@git.overleaf.com/${ID}`, '', 'release-1.0'],
  [`git clone --quiet --single-branch -q https://git@git.overleaf.com/${ID}`], [`git clone -q -b main --single-branch https://git@git.overleaf.com/${ID} 'Thesis'`, 'Thesis', 'main'],
  [`git clone --verbose --progress --no-tags --no-single-branch -v https://git@git.overleaf.com/${ID}`], [`git   clone\thttps://git@git.overleaf.com/${ID}    paper`, 'paper'],
  [`git clone "https://git@git.overleaf.com/${ID}"`], [`git clone https://git@git.overleaf.com/${ID} "${'n'.repeat(200)}"`, 'n'.repeat(150)],
]
const REFUSED = [
  undefined, null, 5, {}, '', '   ', 'hello', ID, 'git clone', `git clone ${ID}`,
  'https://github.com/ana/paper', 'git clone https://github.com/ana/paper', 'git@github.com:ana/paper.git',
  `http://git.overleaf.com/${ID}`, `https://git.overleaf.com/${ID}.git`, `https://evil.example/git.overleaf.com/${ID}`, `https://git.overleaf.com.evil.example/${ID}`,
  `https://ana:secret@git.overleaf.com/${ID}`, `https://git.overleaf.com/${ID.slice(1)}`, `https://git.overleaf.com/${ID}0`, `https://www.overleaf.com/read/${ID}`,
  `https://git.overleaf.com/${ID}?x=1`, `https://git.overleaf.com/${ID}#x`, `https://overleaf.com/project/${ID}`, `ssh://git@git.overleaf.com/${ID}`,
  `git pull ${url}`, `git fetch ${url}`, `sudo git clone ${url}`, `Git clone ${url}`, `"git" clone ${url}`, `git "clone" ${url}`, `cd x; git clone ${url}`,
  `git clone ${url}; rm -rf ~`, `git clone ${url} && cd paper`, `git clone ${url}&`, `git clone ${url} | sh`, `git clone ${url} $(whoami)`, `git clone ${url} \`id\``,
  `git clone ${url} > out`, `git clone ${url} < in`, `git clone ${url} $HOME`, `git clone ${url} a\\ b`, `git clone ${url} a(b)`, `git clone ${url} *`, `git clone ${url} ~`,
  `git clone ${url} a b`, `git clone ${url} "My paper" extra`,
  `git clone --depth 1 ${url}`, `git clone --depth=1 ${url}`, `git clone -c core.sshCommand=x ${url}`, `git clone --config=x=y ${url}`, `git clone --upload-pack=x ${url}`,
  `git clone --template=x ${url}`, `git clone --recurse-submodules ${url}`, `git clone -- ${url}`, `git clone --bare ${url}`, `git clone -x ${url}`,
  `git clone -b ${url}`, 'git clone -b', `git clone --branch= ${url}`, `git clone -b ..bad ${url}`, `git clone -b -x ${url}`, `git clone -b main -b dev ${url}`,
  `git clone -b "a b" ${url}`, `git clone -b 'x;y' ${url}`, `git clone --branch=a..b ${url}`, `git clone -b main. ${url}`, `git clone -b main.lock ${url}`,
  `git clone ${url} --quiet`, `git clone ${url} -q`, `git clone ${url} "unterminated`, `git clone ${url} 'unterminated`, `git clone ${url} "a"b`, `git clone ${url} a"b"`,
  `git clone ${url}\nrm -rf ~`, `git clone ${url} "line\nbreak"`, `git clone ${url} "nul\u0000"`, `git clone ${url} ${'x'.repeat(2100)}`,
  // Writer's own extra forms are addresses, not lines the library reads: still refused here.
  `https://www.overleaf.com/git/${ID}`, 'file:///tmp/repo.git', 'git clone file:///tmp/repo.git',
]

test("the case table shared with Writer: every accepted line read alike, every other refused", () => {
  for (const [text, name = "", branch = ""] of ACCEPTED) assert.deepEqual(readCloneLine(text), { remote: REMOTE, name, branch }, JSON.stringify(text));
  for (const text of REFUSED) assert.equal(readCloneLine(text), null, JSON.stringify(text));
});
