// Stand-in for an assistant CLI in runner tests.
// Usage: node fake-cli.cjs <mode> [arg]
//   print <fixture>   print the fixture file, line by line, then exit 0
//   edit <file>       append a line to <file> in the cwd, then print the fixture given as FAKE_FIXTURE
//   fail              write "not logged in" to stderr and exit 1
//   hang              print nothing and wait (for stop())
//   crlf <fixture>    print the fixture with CRLF endings, split mid-line
const fs = require('node:fs');
const [mode, arg] = process.argv.slice(2);
process.stdin.resume();
process.stdin.on('error', () => {});

if (mode === 'print') {
  process.stdout.write(fs.readFileSync(arg, 'utf8'));
} else if (mode === 'crlf') {
  const text = fs.readFileSync(arg, 'utf8').replace(/\r?\n/g, '\r\n');
  const mid = Math.floor(text.length / 2);
  process.stdout.write(text.slice(0, mid));
  setTimeout(() => process.stdout.write(text.slice(mid)), 50);
} else if (mode === 'edit') {
  fs.appendFileSync(arg, '\n% edited\n');
  fs.writeFileSync('created.tex', 'new');
  process.stdout.write(fs.readFileSync(process.env.FAKE_FIXTURE, 'utf8'));
} else if (mode === 'fail') {
  process.stderr.write('not logged in\n');
  process.exit(1);
} else if (mode === 'hang') {
  setInterval(() => {}, 1000);
}
if (mode === 'print' || mode === 'edit') setTimeout(() => process.exit(0), 20);
