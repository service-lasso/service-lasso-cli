"""Generated HTTP authority: guarded mutation/wait parity, never a live Core."""
import argparse
import copy
import http.server
import json
import re
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time

parser=argparse.ArgumentParser()
parser.add_argument('--bin',type=Path)
parser.add_argument('--reference',type=Path,default=Path(__file__).resolve().parents[2]/'dist/index.js')
parser.add_argument('--node',type=Path,default=Path(shutil.which('node') or 'missing-node'))
args=parser.parse_args()
node=str(args.node.resolve(strict=True));reference=str(args.reference.resolve(strict=True))
clients=[('Node',[node,reference])]
if args.bin:clients.append(('Rust',[str(args.bin.resolve(strict=True))]))
at='2030-01-01T00:00:00.000Z';later='2030-01-01T00:00:01.000Z';end='2030-01-02T00:00:00.000Z'
secret,admin='private-mutation-token','private-registration-token'
phrase='confirm service-start '+'a'*32
removal_phrase='confirm service-remove-retain-data '+'b'*32
calls=[];effects={};mode='ok';polls=0;active_action='service_start'
available=dict(supported=True,available=True,reasonCode=None)
operation=dict(operationId='operation-fixture-0001',actionId='service_start',serviceId='demo',targets=['demo'],
               status='running',phase='executing',outcome=None,correlationId='correlation-1',
               createdAt=at,updatedAt=at,expiresAt=end,cancellationSupported=False)
registration=dict(id='sro_'+'a'*32,kind='service_registration',status='completed',replayed=False,
                  actorId='actor',repo='owner/repository',tag='v1',sourceCommit='a'*40,
                  serviceId='demo',version='1.0.0',createdAt=at,completedAt=later,errorCode=None)
def form(grant=True):
    return dict(serviceId='demo',definitionRevision='definition-1',generation='generation-1',
        categories=[dict(code=c,disposition=('eligible_remove' if grant else 'unknown') if c=='runtime_artifacts' else 'retain')
                    for c in ['runtime_artifacts','config','userdata','backups','logs','private_recovery']],
        availability=available if grant else dict(supported=True,available=False,reasonCode='service_running'),
        expectedRevision='removal-revision-1' if grant else None)
def envelope(data):return dict(contractVersion='service-lasso-operator.v2',requestId='request-1',generatedAt=at,data=data)
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_):pass
    def send(self,data,status=200,wrapped=True):
        self.send_response(status);self.end_headers()
        try:self.wfile.write(json.dumps(envelope(data) if wrapped else data).encode())
        except (BrokenPipeError,ConnectionResetError):pass
    def do_GET(self):
        global polls
        case=mode;calls.append(('GET',self.path,None,self.headers.get('Authorization'),self.headers.get('x-service-lasso-admin-token')))
        if case in ['denied','poll-denied']:return self.send(secret,403,False)
        if self.path.endswith('/lifecycle-availability'):
            grant=dict(available)
            if case=='unavailable':grant['available']=False;grant['reasonCode']='permission_denied'
            return self.send(dict(serviceId='other' if case=='wrong-service' else 'demo',definitionRevision='definition-1',
                capabilities=[dict(id='service_start',availability=grant)],
                mutationBindings=[dict(actionId='service_start',expectedRevision='stale' if case=='stale' else 'definition-1',availability=grant)]))
        if self.path.endswith('/removal-form'):return self.send(form(case!='unavailable'))
        if self.path.startswith('/api/operator/operations/'):
            value=dict(registration)
            if case=='private-registration':value['privateDebug']=secret
            return self.send(dict(operation=value),wrapped=False)
        if self.path.startswith('/api/operator/v2/operations/'):
            polls+=1;value=dict(operation,actionId=active_action)
            if case=='private-operation':value['privateDebug']=secret
            if case=='timeout':time.sleep(2)
            if case=='wrong-operation':value['correlationId']='other-correlation'
            elif case!='timeout' and not(case=='slow-success' and polls==1):
                outcome={'failed':'failed','cancelled':'cancelled','unknown':'unknown_after_crash'}.get(case,'succeeded')
                value.update(status=outcome,phase='completed',outcome=outcome,updatedAt=later)
            return self.send(dict(operation=value))
        return self.send({},404)
    def do_POST(self):
        global active_action
        raw=self.rfile.read(int(self.headers.get('Content-Length','0')));body=json.loads(raw or b'{}')
        calls.append(('POST',self.path,body,self.headers.get('Authorization'),self.headers.get('x-service-lasso-admin-token')))
        if mode=='denied':return self.send(secret,403,False)
        if mode=='redirect':
            self.send_response(302);self.send_header('Location','/credential-leak');self.end_headers();return
        if self.path.endswith('/preview'):
            removal=body['actionId']=='service_remove_retain_data'
            preview=dict(planId='plan-1',serviceId='demo',actionId=body['actionId'],
                definitionRevision=body['definitionRevision'],expectedRevision='other' if mode=='wrong-preview' else body['expectedRevision'],
                generation='generation-1',modelEpoch='epoch-1',targets=['demo'],effects=['retain_data'] if removal else ['start_runtime'],
                availability=available,confirmation=dict(required=True,id='confirmation-1',
                    phraseKey='invalid' if mode=='bad-phrase' else removal_phrase if removal else phrase,expiresAt=end),expiresAt=end)
            if mode=='no-confirmation':preview.update(targets=[],effects=[],confirmation=dict(required=False,id=None,phraseKey=None,expiresAt=None))
            if mode=='private-preview':preview['privateDebug']=secret;preview['confirmation']['privateDebug']=admin
            return self.send(preview)
        if self.path.endswith('/execute'):
            expected=removal_phrase if body.get('actionId')=='service_remove_retain_data' else phrase
            if body['confirmationResponse']!=expected:return self.send(secret,409,False)
            if body['expectedRevision'] not in ['definition-1','removal-revision-1']:return self.send(secret,409,False)
            key=body['idempotencyKey'];context=json.dumps(body,sort_keys=True)
            if key in effects and effects[key]!=context:return self.send(secret,409,False)
            effects[key]=context
            if mode=='transport-loss':
                self.connection.shutdown(socket.SHUT_RDWR);self.connection.close();return
            result=copy.deepcopy(operation)
            if body.get('actionId')=='service_remove_retain_data':result['actionId']='service_remove_retain_data'
            active_action=result['actionId']
            accepted=dict(kind='accepted',operation=result)
            if mode=='wrong-initial-service':result.update(serviceId='foreign',targets=['foreign'])
            if mode=='wrong-initial-action':result['actionId']='service_stop'
            if mode=='wrong-initial-kind':accepted['kind']='not-accepted'

            if mode=='private-accepted':accepted['privateDebug']=secret;result['privateDebug']=admin
            return self.send(accepted)
        if self.path.endswith('/cancel'):
            if mode.startswith('cancel-'):
                return self.send(dict(operationId=operation['operationId'],actionId=operation['actionId'],status=mode[len('cancel-'):]))
            return self.send(secret,409,False)
        if self.path=='/api/runtime/actions/importService':
            value=dict(registration)
            if mode=='private-registration':value['privateDebug']=secret
            if mode=='registration-conflict':value.update(status='conflict',errorCode='service_conflict')
            return self.send(dict(operation=value),status=409 if mode=='registration-conflict' else 200,wrapped=False)
        return self.send({},404)
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
threading.Thread(target=server.serve_forever,daemon=True).start()
origin='http://127.0.0.1:'+str(server.server_port)
execute=['operator','execute','demo','--plan-id','plan-1','--idempotency-key','explicit-key-1',
         '--confirmation-id','confirmation-1','--confirmation-response',phrase,'--expected-revision','definition-1']
register=['service','register','--repo','owner/repository','--tag','v1','--expected-commit','a'*40,
          '--expected-manifest-sha256','b'*64,'--idempotency-key','registration-key-1']
checks=0;privacy_checks=0
with tempfile.TemporaryDirectory() as home:
    environment=dict(PATH='',HOME=home,USERPROFILE=home,SERVICE_LASSO_CORE_TOKEN=secret,SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN=admin)
    def run(argv,success=True,case='ok',code=None,json_flag=True):
        global mode,polls,checks,active_action
        observed=[]
        for name,client in clients:
            mode=case;polls=0;active_action='service_start';before=len(calls)
            result=subprocess.run([*client,'--core-url',origin,*argv,*(['--json'] if json_flag else [])],
                                  env=environment,cwd=home,capture_output=True,text=True,timeout=8)
            assert (result.returncode==0)==success,(name,argv,result)
            assert secret not in result.stdout+result.stderr and admin not in result.stdout+result.stderr,(name,result)
            if code:assert '['+code+']' in result.stderr,(name,argv,result.stderr)
            batch=copy.deepcopy(calls[before:])
            # Node leaks the presentation flag into the legacy registration request;
            # it is not part of the typed server input and has no effect semantics.
            for method,path,body,_,_ in batch:
                if path=='/api/runtime/actions/importService':body.pop('json',None)
                if method=='POST' and path.endswith('/execute') and argv[:2]!=['operator','execute']:
                    assert re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}',body['idempotencyKey'])
                    body['idempotencyKey']='<fresh-key>'
            observed.append((result.returncode,result.stdout,result.stderr,batch))
        if len(observed)==2:assert observed[0]==observed[1],(argv,observed)
        checks+=1
        return observed[0]
    preview=run(['operator','preview','demo','service_start'])
    assert json.loads(preview[1])['confirmation']['phraseKey']==phrase
    assert [c[0] for c in preview[3]]==['GET','POST'] and not effects
    run(['operator','preview','demo','service_start'],case='no-confirmation')
    run(['operator','run','demo','service_start','--confirm'],False,'no-confirmation','action_unavailable')
    for argv in [execute,['operator','run','demo','service_start'],['operator','cancel','operation-fixture-0001'],register]:
        denied=run(argv,False,code='confirmation_required');assert not denied[3]
    accepted=run(execute+['--confirm']);assert json.loads(accepted[1])['operation']['operationId']==operation['operationId']
    count=len(effects);run(execute+['--confirm']);assert len(effects)==count
    wait=run(execute+['--confirm','--wait','--timeout','1'])
    assert json.loads(wait[1])['operation']['outcome']=='succeeded'
    slow=run(execute+['--confirm','--wait','--timeout','1'],case='slow-success')
    assert [c[0] for c in slow[3]]==['POST','GET','GET']
    for flag,bad in [('--confirmation-response','incorrect'),('--expected-revision','stale'),('--plan-id','changed-context')]:
        changed=execute.copy();changed[changed.index(flag)+1]=bad
        rejected=run(changed+['--confirm'],False,code='core_api_error');assert len(rejected[3])==1
    for case,code in [('wrong-operation','invalid_core_response'),('timeout','operation_timeout'),
                      ('failed','operation_unsuccessful'),('cancelled','operation_unsuccessful'),('unknown','operation_unsuccessful'),('poll-denied','core_api_error')]:
        run(execute+['--confirm','--wait','--timeout','1'],False,case,code)
    for extra in [['--timeout','1'],['--wait','--timeout','0'],['--wait','--timeout','601']]:
        denied=run(execute+['--confirm',*extra],False,code='invalid_timeout');assert not denied[3]
    for case in ['denied','redirect','transport-loss']:
        result=run(execute+['--confirm'],False,case,'core_api_error' if case=='denied' else 'core_unreachable')
        assert len(result[3])==1
    run(['operator','run','demo','service_start','--confirm'])
    for case,code in [('stale','action_unavailable'),('unavailable','action_unavailable'),('wrong-service','action_unavailable'),
                      ('wrong-preview','invalid_core_response'),('bad-phrase','invalid_core_response')]:
        result=run(['operator','run','demo','service_start','--confirm'],False,case,code)
        assert all(not c[1].endswith('/execute') for c in result[3])
    result=run(['operator','cancel','operation-fixture-0001','--confirm'],False,code='core_api_error')
    assert len(result[3])==1
    for case in ['cancel-requested','cancel-unsupported','cancel-too_late']:
        result=run(['operator','cancel','operation-fixture-0001','--confirm'],case=case)
        assert json.loads(result[1])['status']==case[len('cancel-'):] and len(result[3])==1
    registered=run(register+['--confirm']);assert json.loads(registered[1])==registration
    assert registered[3][0][4]==admin
    conflict=run(register+['--confirm'],case='registration-conflict');assert json.loads(conflict[1])['status']=='conflict'
    run(['operator','operation',operation['operationId']])
    run(['service','operation',registration['id']])
    for flag,bad in [('--repo','invalid'),('--tag','../bad'),('--expected-commit','A'*40),('--expected-manifest-sha256','short'),('--idempotency-key','tiny')]:
        changed=register.copy();changed[changed.index(flag)+1]=bad
        rejected=run(changed+['--confirm'],False,code='invalid_idempotency_key' if flag=='--idempotency-key' else 'invalid_release_reference')
        assert not rejected[3]
    removal=run(['service','remove','demo'],False,code='confirmation_required')
    assert len(removal[3])==1 and removal[3][0][0]=='GET'
    removed=run(['service','remove','demo','--confirm','--timeout','1'])
    result=json.loads(removed[1]);assert result['operation']['outcome']=='succeeded'
    assert result['preview']['actionId']=='service_remove_retain_data'
    assert removal_phrase not in removed[1]+removed[2] and 'confirmation-1' not in removed[1]
    run(['service','remove','demo','--confirm','--timeout','1'],json_flag=False)
    unavailable=run(['service','remove','demo','--confirm'],False,'unavailable','service_removal_unavailable')
    assert json.loads(unavailable[1])['availability']['available'] is False
    assert len(unavailable[3])==1
    if args.bin:
        for argv,case in [(['operator','preview','demo','service_start'],'private-preview'),
                          (execute+['--confirm'],'private-accepted'),(register+['--confirm'],'private-registration'),
                          (['operator','operation',operation['operationId']],'private-operation'),
                          (['service','operation',registration['id']],'private-registration')]:
            mode=case
            result=subprocess.run([str(args.bin.resolve()),'--core-url',origin,*argv,'--json'],env=environment,cwd=home,capture_output=True,text=True,timeout=8)
            assert result.returncode==0,result
            assert secret not in result.stdout+result.stderr and admin not in result.stdout+result.stderr,result
            assert 'privateDebug' not in result.stdout
            checks+=1;privacy_checks+=1
        receipt_cases=[]
        for wait in [[],['--wait','--timeout','1']]:
            receipt_cases += [(execute+['--confirm',*wait],case) for case in ['wrong-initial-service','wrong-initial-kind']]
            receipt_cases += [(['operator','run','demo','service_start','--confirm',*wait],case) for case in ['wrong-initial-service','wrong-initial-action','wrong-initial-kind']]
        receipt_cases += [(['service','remove','demo','--confirm','--timeout','1'],case) for case in ['wrong-initial-service','wrong-initial-action','wrong-initial-kind']]
        for argv,case in receipt_cases:
            mode=case;before=len(calls)
            result=subprocess.run([str(args.bin.resolve()),'--core-url',origin,*argv,'--json'],env=environment,cwd=home,capture_output=True,text=True,timeout=8)
            assert result.returncode==1 and not result.stdout and '[invalid_core_response]' in result.stderr,(argv,case,result)
            batch=calls[before:]
            assert sum(c[0]=='POST' and c[1].endswith('/execute') for c in batch)==1
            assert not any(c[1].startswith('/api/operator/v2/operations/') for c in batch),(argv,case,batch)
            checks+=1;privacy_checks+=1
        invalid=subprocess.run([str(args.bin.resolve()).encode(),b'private-confirmation-\xff'],env=environment,cwd=home,capture_output=True,timeout=8)
        assert invalid.returncode==1 and not invalid.stdout and b'private-confirmation' not in invalid.stderr
        checks+=1;privacy_checks+=1
server.shutdown()
print(f'PASS: {checks-privacy_checks} guarded mutation contract cases against '+('/'.join(name for name,_ in clients))+f'; {privacy_checks} Rust-only privacy/receipt-binding cases')
