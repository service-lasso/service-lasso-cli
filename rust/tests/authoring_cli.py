"""Ordinary CLI parity. Production admissions stay empty in both executables."""
import argparse,os,re,shutil,subprocess,tempfile
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--bin',required=True,type=Path);a=p.parse_args()
repo=Path(__file__).resolve().parents[2]
node=shutil.which('node');assert node
binary=a.bin.resolve();count=0
with tempfile.TemporaryDirectory(prefix='cli113-local-') as temp:
 root=Path(temp);bundle=root/'bundle';shutil.copytree(repo/'rust/tests/fixtures/template',bundle)
 env={**os.environ,'HOME':str(root),'XDG_CONFIG_HOME':str(root/'config'),'SERVICE_LASSO_CORE_URL':'not a core URL','SERVICE_LASSO_CORE_TOKEN':'private invalid token canary','SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN':'private invalid admin canary','SERVICE_LASSO_CONNECTIONS_CONFIG':str(root/'absent-profiles')}
 def pair(words,error=None):
  global count
  results=[]
  for executable in ([node,str(repo/'dist/index.js')],[str(binary)]):
   child_env=env.copy()
   if executable[0]==str(binary):child_env['PATH']=''
   r=subprocess.run(executable+words,cwd=root,env=child_env,capture_output=True,text=True,timeout=15)
   assert 'private invalid' not in r.stdout+r.stderr,words
   if error:
    assert r.returncode==1 and not r.stdout,(words,r.returncode,r.stdout)
    assert re.search(r'Error \['+re.escape(error)+r'\]',r.stderr),(words,r.stderr)
   else:
    assert r.returncode==0 and not r.stderr,(words,r.returncode,r.stderr)
    results.append(r.stdout)
  if not error:assert results[0]==results[1],words
  count+=1
 for words in [
  ['service','template'],['service','template','--json'],
  ['--core-url=https://not-called.invalid','service','template'],
  ['--connections='+str(root/'absent'),'service','template'],
  ['service','init','valid-id','--directory','--core-url=https://not-called.invalid','--dry-run','--dry-run'],
  ['service','template','--'],['service','init','valid-id','--dry-run','--'],
  ['service','init','--dry-run','valid-id'],['service','init','--dry-run','--','valid-id'],
  ['service','init','valid-id','--dry-run','--directory','first','--directory','project'],
  ['service','init','valid-id','--dry-run','--dry-run'],
  *[['service','init','valid-id','--name',v,'--dry-run'] for v in ('--','--json','--help','--unknown')],
  ['service','init','valid-id','--directory','--','--dry-run'],
  ['service','init','example-service','--dry-run'],
  ['service','init','example-service','--dry-run','--json'],
  ['service','init','example-service','--directory','new/../project','--dry-run'],
  ['service','init','example-service','--directory='+str(root/'absolute'),'--name','Display name','--dry-run'],
 ]:pair(words)
 for id_ in ('a','Bad_ID','../escape','a'*65):pair(['service','init',id_,'--dry-run'],'invalid_service_id')
 pair(['service','init','example-service'],'template_identity_unavailable')
 pair(['service','init','valid-id','--directory','--core-url=https://not-called.invalid','--dry-run'],'template_identity_unavailable')
 pair(['service','init','example-service','--template-root',str(root/'absent')],'invalid_template_bundle')
 pair(['service','init','example-service','--template-root',str(bundle)],'template_identity_unavailable')
 pair(['service','init','example-service','--template-root',str(bundle),'--dry-run'],'template_identity_unavailable')
 for words in (['completion'],['completion','bash','extra'],['completion','bash','--json'],['service','init'],['service','template','--dry-run'],['service','init','example-service','--unknown'],['completion','--','bash','--json'],['service','init','valid-id','--','--dry-run'],['service','template','--','--json'],['service','init','valid-id','--name','--core-url','--dry-run'],['service','init','valid-id','--template-root','--core-url']):
  for executable in ([node,str(repo/'dist/index.js')],[str(binary)]):
   r=subprocess.run(executable+words,cwd=root,env=env,capture_output=True,text=True,timeout=15)
   assert r.returncode==1 and not r.stdout and 'private invalid' not in r.stderr,(words,r.stdout,r.stderr)
  count+=1
 for shell in ('bash','zsh','powershell'):pair(['completion',shell])
 pair(['completion','fish'],'unsupported_completion_shell')
 for shell in ('bash','zsh','powershell'):pair(['completion','--',shell]);pair(['completion',shell,'--'])
 assert not any((root/name).exists()for name in ('lasso-example-service','service-template-preview','project','absolute','new'))
print('PASS',count,'ordinary local authoring/completion comparisons; no Core/config/credential dependency')
