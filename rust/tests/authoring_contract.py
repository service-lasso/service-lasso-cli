"""Actual controlled Rust/Node authoring comparison; never a production admission."""
import argparse,json,os,re,shutil,subprocess,tempfile
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('fixture_binary',type=Path);a=p.parse_args()
repo=Path(__file__).resolve().parents[2]
source=repo/'rust/tests/fixtures/template'
root=Path(tempfile.mkdtemp(prefix='cli113-authoring-'))
node=root/'driver.mjs'
node.write_text('''import {loadAcceptedTemplateBundle} from %s;
import {materializeAcceptedTemplate} from %s;
import {readFile} from 'node:fs/promises';
try {const admission=JSON.parse(await readFile(%s)); const bundle=await loadAcceptedTemplateBundle(process.argv[2],[admission]); console.log(JSON.stringify(await materializeAcceptedTemplate(process.argv[3],bundle,process.argv[4]==='dry'),null,2));}
catch(e){console.error('Error ['+e.code+']');process.exitCode=1;}
'''%(json.dumps((repo/'dist/template.js').as_uri()),json.dumps((repo/'dist/scaffold.js').as_uri()),json.dumps(str(repo/'rust/tests/fixtures/template-admission.json'))))
count=0

def pair(label,mutate=None,dry=False,dest_setup=None,error=None):
 global count
 results=[]
 for engine in ('node','rust'):
  case=root/(label+'-'+engine);case.mkdir();bundle=case/'bundle';shutil.copytree(source,bundle);dest=case/'project'
  for file in bundle.rglob('*'):
   if file.is_file():file.chmod(0o644)
  if mutate:mutate(bundle)
  if dest_setup:dest_setup(dest)
  marker=case/'helper-ran';helper=case/'helper';helper.write_text('#!/bin/sh\ntouch '+str(marker)+'\n');helper.chmod(0o755)
  cmd=['node',str(node)] if engine=='node' else [str(a.fixture_binary.resolve())]
  r=subprocess.run(cmd+[str(bundle),str(dest),'dry' if dry else 'write'],capture_output=True,text=True,env={**os.environ,'SERVICE_LASSO_CONFINED_HELPER':str(helper)},timeout=10)
  assert not marker.exists(),label
  code=re.search(r'Error \[([^]]+)\]',r.stderr)
  if error:assert r.returncode==1 and code and code[1]==error,(label,engine,r.returncode,r.stderr)
  else:
   assert r.returncode==0,(label,engine,r.stderr)
   value=json.loads(r.stdout);value['directory']='DEST';assert value['dryRun']==dry
   assert dest.exists()!=dry
   results.append(value)
   if not dry:
    for f in ('service.json','config/example.env','.gitattributes'):assert (dest/f).read_bytes()==(source/f).read_bytes()
  if dest_setup:
   retained=case/'outside'/'retained' if dest.is_symlink() else dest/'retained'
   assert retained.read_bytes()==b'unchanged'
   assert not (dest/'service.json').exists()
 if not error:assert results[0]==results[1],label
 count+=1

def existing(d):d.mkdir();(d/'retained').write_bytes(b'unchanged')
def redirect(d):
 outside=d.parent/'outside';outside.mkdir();(outside/'retained').write_bytes(b'unchanged');d.symlink_to(outside,target_is_directory=True)
def replace(name,data):return lambda b:(b/name).write_bytes(data)
try:
 pair('canonical')
 pair('dry',dry=True)
 pair('existing',dest_setup=existing,error='confined_writer_destination_exists')
 if os.name!='nt':pair('redirect',dest_setup=redirect,error='confined_writer_destination_exists')
 pair('missing-contract',lambda b:(b/'template-contract.json').unlink(),error='invalid_template_bundle')
 pair('duplicate-metadata',replace('template-candidate.json',b'{"schemaVersion":1,"schemaVersion":1}'),error='invalid_template_bundle')
 pair('changed-archive',replace('service-template.tar.gz',b'invalid'),error='invalid_template_bundle')
 if os.name!='nt':pair('unsafe-mode',lambda b:(b/'service.json').chmod(0o600),error='invalid_template_bundle')
 pair('changed-payload',replace('service.json',b'changed'),error='invalid_template_bundle')
 pair('unknown-payload',replace('private.txt',b'not admitted'),error='invalid_template_bundle')
 if os.name!='nt':pair('symlink-payload',lambda b:(b/'linked').symlink_to(b/'service.json'),error='invalid_template_bundle')
 pair('forged-admission',lambda b:(b/'template-provenance.json').write_text((b/'template-provenance.json').read_text().replace('controlled-fixture/1.2.3','forged-local/1.2.3')),error='template_identity_unavailable')
 if os.name!='nt':
  outside=root/'redirected-parent-outside';outside.mkdir();parent=root/'redirected-parent';parent.symlink_to(outside,target_is_directory=True)
  bundle=root/'normalized-source';shutil.copytree(source,bundle)
  for file in bundle.rglob('*'):
   if file.is_file():file.chmod(0o644)
  r=subprocess.run([str(a.fixture_binary.resolve()),str(bundle),str(parent/'project'),'write'],capture_output=True,text=True,timeout=10)
  assert r.returncode==1 and 'confined_writer_write_rejected' in r.stderr,r.stderr
  assert not (outside/'project').exists()
 print('PASS',count,'paired controlled authoring cases + ancestor redirect refusal; production catalog remains empty')
finally:shutil.rmtree(root)
