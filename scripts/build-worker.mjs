import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';

async function packageAssets(directory, prefix = '') {
  const entries = [];
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    if (entry.name.startsWith('.') || entry.name === 'server') continue;
    const path = `${directory}/${entry.name}`;
    const route = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) entries.push(...await packageAssets(path, route));
    else entries.push([route, gzipSync(await readFile(path)).toString('base64')]);
  }
  return entries;
}

const assets = Object.fromEntries(await packageAssets('dist'));
const live = (await readFile('worker/live.mjs', 'utf8')).replace('export async function liveResponse', 'async function liveResponse');
const worker = await readFile('worker/site.mjs', 'utf8');
await mkdir('dist/server', {recursive: true});
await writeFile('dist/server/index.js', `const assets = ${JSON.stringify(assets)};\n${live}\n${worker}`);

await mkdir('dist/.openai', {recursive: true});
await writeFile('dist/.openai/hosting.json', await readFile('.openai/hosting.json'));
