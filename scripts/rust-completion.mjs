// Explicit source snapshot maintenance; the Rust executable never runs this generator.
import {readFile,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=new URL('../',import.meta.url);
const write=process.argv.slice(2).join(' ')==='--write';
if(process.argv.length>2&&!write)throw new Error('Use no arguments to check, or --write to refresh snapshots.');
for(const [shell,name] of [['bash','bash.sh'],['zsh','zsh.sh'],['powershell','powershell.ps1']]){
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('dist/index.js',root)),'completion',shell],{cwd:fileURLToPath(root),encoding:'utf8'});
 if(result.status!==0||result.stderr)throw new Error('Completion generation failed.');
 const file=new URL('rust/src/completion/'+name,root);
 if(write)await writeFile(file,result.stdout);else if(await readFile(file,'utf8')!==result.stdout)throw new Error(`Rust ${shell} completion snapshot is stale; build Node and run node scripts/rust-completion.mjs --write.`);
}
console.log('PASS static Rust completion snapshots match declared Node command tree.');
