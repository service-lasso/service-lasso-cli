"""Generated archive refusal and direct extracted client proof. No production admission."""
import argparse,copy,gzip,importlib.util,io,json,os,shutil,struct,subprocess,sys,tarfile,tempfile,zipfile
from pathlib import Path
sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('smoke_rust',ROOT/'scripts/smoke-rust.py')
smoke=importlib.util.module_from_spec(spec);spec.loader.exec_module(smoke)
pkg=smoke.package
p=argparse.ArgumentParser();p.add_argument('--directory',required=True,type=Path);p.add_argument('--expected-version',required=True);p.add_argument('--expected-source-sha',required=True);p.add_argument('--expected-target',required=True);p.add_argument('--expected-archive-sha256',required=True);a=p.parse_args()
original=a.directory.resolve();identity=(a.expected_version,a.expected_source_sha,a.expected_target,a.expected_archive_sha256)
candidate,files=smoke.verify(original,*identity)
print(json.dumps(smoke.run_smoke(original,*identity)))
count=0
with tempfile.TemporaryDirectory(prefix='cli114-negative-') as home:
 home=Path(home).resolve()
 def refusal(label,mutate,code=None,forged_pin=False):
  global count
  case=home/label;shutil.copytree(original,case)
  modified=copy.deepcopy(candidate)
  new_hash=mutate(case,modified)
  expected=new_hash if forged_pin else identity[-1]
  try:smoke.verify(case,*identity[:-1],expected)
  except (ValueError,OSError,EOFError,zipfile.BadZipFile) as e:
   if code is not None:assert str(e)==code,(label,str(e),code)
  else:raise AssertionError('unsafe archive admitted: '+label)
  count+=1
 def write_candidate(case,c):
  data=pkg.encoded(c);(case/'candidate.json').write_bytes(data)
  row=c['assets'][0];(case/'SHA256SUMS.txt').write_bytes(f"{row['sha256']}  {row['name']}\n{pkg.digest(data)}  candidate.json\n".encode())
 def change_metadata(key,value):
  def change(case,c):c[key]=value;write_candidate(case,c)
  return change
 def payload(case,c,data):
  row=c['assets'][0];(case/row['name']).write_bytes(data);row.update(sha256=pkg.digest(data),size=len(data));write_candidate(case,c);return row['sha256']
 def forged(entries):return lambda case,c:payload(case,c,pkg.archive(entries,a.expected_target))
 name=candidate['command'];raw=files[name][0];provenance=files['provenance.json'][0]
 refusal('changed-byte',lambda case,c:(case/c['assets'][0]['name']).write_bytes(b'changed'),'archive_digest_mismatch')
 refusal('wrong-source',change_metadata('source',{'repository':'service-lasso/service-lasso-cli','commit':'0'*40}),'source_identity_mismatch')
 refusal('wrong-version',change_metadata('version','0.0.0'),'candidate_identity_mismatch')
 refusal('wrong-target',change_metadata('target','foreign-platform'),'candidate_identity_mismatch')
 refusal('schema-boolean',change_metadata('schemaVersion',True),'candidate_identity_mismatch')
 refusal('extra-metadata',change_metadata('extra','private-fixture'),'invalid_metadata_shape')
 refusal('duplicate-metadata',lambda case,c:(case/'candidate.json').write_bytes(b'{"schemaVersion":1,'+(case/'candidate.json').read_bytes()[1:]),'duplicate_metadata')
 refusal('changed-sums',lambda case,c:(case/'SHA256SUMS.txt').write_bytes(b'wrong'),'checksum_manifest_mismatch')
 refusal('traversal',forged([('../outside',b'not-written',0o755),('provenance.json',provenance,0o644)]),'archive_inventory_mismatch',True)
 refusal('extra-member',forged([(name,raw,0o755),('provenance.json',provenance,0o644),('extra',b'not-admitted',0o644)]),'unsafe_archive_entry',True)
 refusal('duplicate-member',forged([(name,raw,0o755),(name,raw,0o755)]),'unsafe_archive_entry',True)
 refusal('unsafe-mode',forged([(name,raw,0o777),('provenance.json',provenance,0o644)]),'payload_identity_mismatch',True)
 # ZIP checks its closed two-member count before the common inventory check.
 refusal('missing-member',forged([(name,raw,0o755)]),'unsafe_archive_entry'if a.expected_target.startswith('win32-')else'archive_inventory_mismatch',True)
 refusal('truncated',lambda case,c:payload(case,c,b'not an archive'),forged_pin=True)
 if os.name!='nt':
  def redirected(case,c):
   path=case/c['assets'][0]['name'];path.unlink();path.symlink_to(original/c['assets'][0]['name'])
  refusal('redirected-input',redirected,'redirected_path')
 if os.name=='nt':
  import subprocess
  outside=home/'junction-target';outside.mkdir();redirect=home/'junction'
  subprocess.run(['cmd','/c','mklink','/J',str(redirect),str(outside)],check=True,capture_output=True)
  try:pkg.plain_path(redirect/'new-output')
  except ValueError as e:assert str(e)=='redirected_path'
  else:raise AssertionError('junction ancestor admitted')
  assert not (outside/'new-output').exists();count+=1
 if not a.expected_target.startswith('win32-'):
  stream=io.BytesIO()
  with tarfile.open(fileobj=stream,mode='w',format=tarfile.USTAR_FORMAT)as bundle:
   info=tarfile.TarInfo(name);info.type=tarfile.SYMTYPE;info.linkname='../outside';bundle.addfile(info)
  refusal('link-entry',lambda case,c:payload(case,c,gzip.compress(stream.getvalue(),mtime=0)),'unsafe_archive_entry',True)
 # A declared matrix/runner mismatch must stop before any build or Git dependency.
 actual=pkg.host();system,arch=actual.split('-');wrong=system+'-'+('arm64'if arch=='x64'else'x64')
 mismatch=home/'mismatched-label';unused=home/'must-not-build'
 trial=subprocess.run([sys.executable,'-B',str(ROOT/'rust/tests/package_workflow.py'),'--expected-target',wrong,'--output',str(mismatch),'--target-dir',str(unused),'--core-source',str(ROOT),'--expected-core-revision','0'*40,'--core-target-dir',str(home/'unused-core')],env={**os.environ,'PATH':''},capture_output=True,text=True,timeout=15)
 assert trial.returncode==1
 failure=json.loads((mismatch/'qualification.json').read_bytes())
 assert failure['failure']=={'stage':'identity','kind':'ValueError'} and failure['expectedTarget']==wrong and failure['target']==actual
 assert not unused.exists()and not(home/'unused-core').exists()and not(mismatch/'first').exists()and not(mismatch/'next').exists()
 count+=1
 # Header admission is structural proof, not native execution on a foreign platform.
 for target in pkg.TARGETS:
  data=bytearray(512);system,arch=target.split('-')
  if system=='linux':data[:6]=b'\x7fELF\x02\x01';struct.pack_into('<H',data,16,2);struct.pack_into('<H',data,18,62 if arch=='x64'else 183)
  elif system=='darwin':data[:4]=b'\xcf\xfa\xed\xfe';struct.pack_into('<I',data,4,0x01000007 if arch=='x64'else 0x0100000c);struct.pack_into('<I',data,12,2)
  else:data[:2]=b'MZ';struct.pack_into('<I',data,60,64);data[64:68]=b'PE\0\0';struct.pack_into('<H',data,68,0x8664 if arch=='x64'else 0xaa64);struct.pack_into('<H',data,88,0x20b)
  pkg.native(data,target)
  other=system+'-'+('arm64'if arch=='x64'else'x64')
  try:pkg.native(data,other)
  except ValueError as e:assert str(e)=='wrong_architecture'
  else:raise AssertionError('wrong CPU admitted')
  count+=1
 assert not (home/'outside').exists()
print('PASS',count,'archive/input/native-header refusals with exact held payload identity')
