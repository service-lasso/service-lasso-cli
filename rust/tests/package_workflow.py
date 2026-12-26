"""Matching-host qualification recipe. Produces development evidence, never publishes."""
import argparse,importlib.util,json,os,subprocess,sys
from pathlib import Path
sys.dont_write_bytecode=True
ROOT=Path(__file__).resolve().parents[2]
def load(name,file):
 spec=importlib.util.spec_from_file_location(name,file);module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
smoke=load('smoke_rust',ROOT/'scripts/smoke-rust.py');pkg=smoke.package
catalog=load('catalog_archive',ROOT/'rust/tests/catalog_archive.py')
p=argparse.ArgumentParser();p.add_argument('--expected-target',required=True,choices=pkg.TARGETS);p.add_argument('--output',required=True,type=Path);p.add_argument('--target-dir',required=True,type=Path);p.add_argument('--core-source',required=True,type=Path);p.add_argument('--expected-core-revision',required=True);p.add_argument('--core-target-dir',required=True,type=Path);a=p.parse_args()
output=pkg.plain_path(a.output);pkg.require(not output.exists()and not output.is_relative_to(ROOT),'private_absent_output_required');output.mkdir(mode=0o700)
report={'schemaVersion':1,'classification':'generated-rust-artifact-qualification','productionAdmission':False,'status':'FAIL','stages':[]}
phase='identity'
def command(words,cwd=ROOT,env=None):subprocess.run([str(s)for s in words],cwd=cwd,env=env,check=True,timeout=1200)
def record(name,value=True):report['stages'].append({'name':name,'result':value})
try:
 target=pkg.host();report.update(target=target,expectedTarget=a.expected_target,coreRevision=a.expected_core_revision)
 pkg.require(target==a.expected_target,'matching_host_required')
 revision=pkg.tool(['git','rev-parse','HEAD']);triple=pkg.TARGETS[target]
 report.update(sourceRevision=revision)
 phase='first-artifact';version='0.1.0-dev.'+revision[:7]
 first=pkg.build(output/'first',version,revision,target,a.target_dir)
 record(phase,first['assets'][0])
 phase='next-artifact';second=pkg.build(output/'next',version+'.next',revision,target,a.target_dir)
 record(phase,second['assets'][0])
 phase='archive-contract'
 command([sys.executable,'-B',ROOT/'rust/tests/package_contract.py','--directory',output/'first','--expected-version',version,'--expected-source-sha',revision,'--expected-target',target,'--expected-archive-sha256',first['assets'][0]['sha256']])
 record(phase)
 record('next-direct-smoke',smoke.run_smoke(output/'next',second['version'],revision,target,second['assets'][0]['sha256']))
 phase='fixture-digest-signatures'
 for label in ('first','next'):
  command(['cargo','run','--locked','--manifest-path',ROOT/'rust/Cargo.toml','--target',triple,'--target-dir',a.target_dir,'--example','digest_fixture','--',output/label/'SHA256SUMS.txt',output/(label+'-fixture-signature.json')],env=dict(os.environ,CARGO_INCREMENTAL='0'))
 record(phase,{'classification':'ephemeral-controlled-signer-only','productionTrust':False,'casesPerArtifact':3})
 phase='core-launcher-build'
 core=a.core_source.resolve(strict=True)
 def core_revision():return subprocess.check_output(['git','rev-parse','HEAD'],cwd=core,text=True).strip()
 assert core_revision()==a.expected_core_revision
 command(['cargo','build','--locked','--manifest-path',core/'rust/launcher/Cargo.toml','--target',triple,'--target-dir',a.core_target_dir],cwd=core,env=dict(os.environ,CARGO_INCREMENTAL='0'))
 assert core_revision()==a.expected_core_revision
 launcher=a.core_target_dir.resolve()/triple/'debug'/('service-lasso.exe'if target.startswith('win32-')else'service-lasso')
 record(phase,{'sourceRevision':a.expected_core_revision,'sha256':pkg.digest(launcher.read_bytes())})
 phase='actual-offline-catalog'
 result=catalog.qualify(launcher,core,a.expected_core_revision,[(output/'first',version,revision,target,first['assets'][0]['sha256']),(output/'next',second['version'],revision,target,second['assets'][0]['sha256'])])
 assert result['retainedPriorAfterFailedReplacement']and result['verifiedOfflineReuse']
 record(phase,result)
 assert pkg.tool(['git','rev-parse','HEAD'])==revision and not pkg.tool(['git','status','--porcelain'])
 report['status']='PASS'
except Exception as error:
 report['failure']={'stage':phase,'kind':type(error).__name__}
 (output/'qualification.json').write_bytes(pkg.encoded(report))
 raise
else:
 (output/'qualification.json').write_bytes(pkg.encoded(report))
 print(json.dumps({'status':'PASS','target':target,'sourceRevision':revision,'evidence':str(output/'qualification.json')}))
