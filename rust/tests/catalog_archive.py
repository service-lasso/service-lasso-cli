"""Actual catalog/launcher verification of generated offline Rust archives.
Preparation is generated; no network acquisition or production rollback is claimed.
"""
import argparse,copy,hashlib,http.server,importlib.util,json,os,subprocess,sys,tempfile,threading
from pathlib import Path
sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('smoke_rust',ROOT/'scripts/smoke-rust.py')
smoke=importlib.util.module_from_spec(spec);spec.loader.exec_module(smoke)
pkg=smoke.package

def qualify(launcher,core_source,core_revision,artifacts):
 launcher=Path(launcher).resolve(strict=True);core_source=Path(core_source).resolve(strict=True)
 def source_revision():return subprocess.check_output(['git','rev-parse','HEAD'],cwd=core_source,text=True).strip()
 assert source_revision()==core_revision
 assert 1<=len(artifacts)<=2
 admitted=[]
 for directory,version,revision,target,pin in artifacts:
  candidate,files=smoke.verify(directory,version,revision,target,pin)
  assert target==pkg.host()
  admitted.append((Path(directory),candidate,files))
 with tempfile.TemporaryDirectory(prefix='cli114-catalog-')as private:
  private=Path(private).resolve();services=private/'services';provider=services/'@cli';provider.mkdir(parents=True)
  workspace=private/'workspace';cache=workspace/'.service-lasso-operators'
  env={'PATH':'','HOME':str(private),'USERPROFILE':str(private),'TERM':'dumb',
       'SERVICE_LASSO_SERVICES_ROOT':str(services),'SERVICE_LASSO_WORKSPACE_ROOT':str(workspace),
       'LASSO_BROKER_STATUS_TOKEN':'private-broker-canary','LASSO_MCP_READ_TOKEN':'private-mcp-canary'}
  for key in ('SystemRoot','SYSTEMROOT','TEMP','TMP'):
   if key in os.environ:env[key]=os.environ[key]
  def manifest(candidate):
   value=json.loads((core_source/'services/@cli/service.json').read_bytes())
   asset=candidate['assets'][0];version=candidate['version'];target=candidate['target'];name=candidate['command']
   value['version']=version;value['artifact']['source']={'type':'github-release','repo':'service-lasso/service-lasso-cli','tag':version}
   value['artifact']['platforms']={target:{'assetName':asset['name'],'assetUrl':f"https://github.com/service-lasso/service-lasso-cli/releases/download/{version}/{asset['name']}",
     'archiveType':'zip'if target.startswith('win32-')else'tar.gz','command':'./'+name,'args':[],'sha256':asset['sha256'],'checksum':{'algorithm':'sha256','assetName':'SHA256SUMS.txt'}}}
   return value
  def select(value):(provider/'service.json').write_text(json.dumps(value))
  def run(words,success=True,extra=None):
   result=subprocess.run([str(launcher),'cli',*words],env={**env,**(extra or{})},cwd=private,capture_output=True,text=True,timeout=20)
   assert result.returncode==(0 if success else 1),(words,result.returncode,result.stderr)
   assert 'private-'not in result.stdout+result.stderr
   if not success:assert not result.stdout
   return result.stdout
  first=manifest(admitted[0][1]);select(first)
  run(['--help'],False)
  assert not workspace.exists()
  def rust_path(path):
   # Rust canonicalizes the cache to Windows extended-length spelling.
   # Receipts must use that same identity, rather than weakening its comparison.
   value=str(path.resolve(strict=True))
   prefix="\\\\?\\"
   if os.name=='nt'and not value.startswith(prefix):
    assert len(value)>=3 and value[1:3]==':\\','local drive fixture required'
    value=prefix+value
   return value
  def prepare(directory,candidate,files):
   value=manifest(candidate);target=candidate['target'];system,arch=target.split('-');d=value['artifact']['platforms'][target]
   selection={'service_id':'@cli','version':candidate['version'],'host':{'platform':system,'arch':arch},'platform_key':target,
     'repo':'service-lasso/service-lasso-cli','tag':candidate['version'],'asset_name':d['assetName'],'archive_type':d['archiveType'],
     'asset_url':d['assetUrl'],'sha256':d['sha256'],'checksum_asset':'SHA256SUMS.txt','command':d['command'],'args':[]}
   key=pkg.digest(json.dumps(selection,separators=(',',':')).encode())
   active=cache/key;active.mkdir(parents=True,mode=0o700);cache.chmod(0o700)
   payload=smoke.extract(files,active/'payload')
   archive=(directory/d['assetName']).read_bytes();(active/'source.archive').write_bytes(archive)
   receipt={'selection':selection,'sha256':d['sha256'],'size':len(archive),'root':rust_path(payload),'command':rust_path(payload/candidate['command']),
     'args':[],'reused':False,'files':{name:pkg.digest(data)for name,(data,_)in sorted(files.items())}}
   (active/'receipt.json').write_text(json.dumps(receipt))
   return value,active,receipt
  first,old,old_receipt=prepare(*admitted[0]);select(first)
  old_identity={str(p.relative_to(old)):pkg.digest(p.read_bytes())for p in old.rglob('*')if p.is_file()}
  for _ in range(2):assert run(['--version'])==first['version']+'\n'
  assert 'service-lassoctl'in run(['--help'])
  assert '.service-lasso-cli'in run(['--core-url','http://127.0.0.1:1','config','path'])
  seen=[]
  class Handler(http.server.BaseHTTPRequestHandler):
   def log_message(self,*_):pass
   def do_GET(self):
    seen.append((self.path,self.headers.get('Authorization')));self.send_response(200);self.end_headers();self.wfile.write(b'{"ok":true}')
  server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
  try:
   assert json.loads(run(['--core-url',f'http://127.0.0.1:{server.server_port}','instance','status','--json'],extra={'SERVICE_LASSO_CORE_TOKEN':'generated-client-token'}))=={'ok':True}
   assert seen==[('/api/health','Bearer generated-client-token')]
  finally:server.shutdown();server.server_close()
  for mode in ('repo','command','pin','version','disabled','url'):
   bad=copy.deepcopy(first);d=bad['artifact']['platforms'][admitted[0][1]['target']]
   if mode=='repo':bad['artifact']['source']['repo']='other/repo'
   elif mode=='command':d['command']='../other'
   elif mode=='pin':d['sha256']='0'*64
   elif mode=='version':bad['artifact']['source']['tag']='other-version'
   elif mode=='disabled':bad['enabled']=False
   else:d['assetUrl']='https://example.invalid/redirect'
   select(bad);run(['--version'],False)
  select(first)
  retention=False
  if len(admitted)==2:
   current,active,receipt=prepare(*admitted[1]);select(current)
   assert run(['--version'])==current['version']+'\n'
   archive=(active/'source.archive').read_bytes();(active/'source.archive').write_bytes(archive+b'changed')
   run(['--version'],False);(active/'source.archive').write_bytes(archive)
   command=Path(receipt['command']);command.write_bytes(command.read_bytes()+b'changed');receipt['files'][command.name]=pkg.digest(command.read_bytes())
   (active/'receipt.json').write_text(json.dumps(receipt));run(['--version'],False)
   select(first);assert run(['--version'])==first['version']+'\n';retention=True
  assert old_identity=={str(p.relative_to(old)):pkg.digest(p.read_bytes())for p in old.rglob('*')if p.is_file()}
 assert source_revision()==core_revision
 return {'classification':'generated-offline-installation-actual-catalog-launch','coreRevision':core_revision,
   'launcherSHA256':pkg.digest(launcher.read_bytes()),'target':admitted[0][1]['target'],'verifiedOfflineReuse':True,
   'retainedPriorAfterFailedReplacement':retention,'productionAcquisition':False,'automaticRollback':False,'nodeOnPath':False,'goOnPath':False}

if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--launcher',required=True,type=Path);p.add_argument('--core-source',required=True,type=Path);p.add_argument('--expected-core-revision',required=True)
 p.add_argument('--directory',required=True,type=Path);p.add_argument('--expected-version',required=True);p.add_argument('--expected-source-sha',required=True);p.add_argument('--expected-target',required=True);p.add_argument('--expected-archive-sha256',required=True)
 a=p.parse_args();print(json.dumps(qualify(a.launcher,a.core_source,a.expected_core_revision,[(a.directory,a.expected_version,a.expected_source_sha,a.expected_target,a.expected_archive_sha256)])))
