"""Execute source-owned static helpers with available real shells; no dynamic state."""
from pathlib import Path
import shutil,subprocess,tempfile
root=Path(__file__).resolve().parents[2]
assets=root/'rust/src/completion'
count=0
with tempfile.TemporaryDirectory(prefix='cli113-completion-') as temp:
 home=Path(temp)
 tests={
 'bash':('bash.sh',['bash','-s'],'''COMP_WORDS=(service-lassoctl operator r); COMP_CWORD=2; _service_lassoctl_completion; printf '%s\\n' "${COMPREPLY[@]}"
COMP_WORDS=(service-lassoctl --core-url ''); COMP_CWORD=2; _service_lassoctl_completion; printf 'value:%s\\n' "${COMPREPLY[@]}"
COMP_WORDS=(service-lassoctl service -- ''); COMP_CWORD=3; _service_lassoctl_completion; printf 'after:%s\\n' "${COMPREPLY[@]}"
''','run\nvalue:\nafter:\n'),
 'zsh':('zsh.sh',['zsh','-f'],'''words=(service-lassoctl operator r); CURRENT=3; _service_lassoctl_completion; print -l -- $reply
words=(service-lassoctl --core-url ''); CURRENT=3; _service_lassoctl_completion; print "value:$#reply"
words=(service-lassoctl service -- ''); CURRENT=4; _service_lassoctl_completion; print "after:$#reply"
''','run\nvalue:0\nafter:0\n'),
 'pwsh':('powershell.ps1',['pwsh','-NoProfile','-NonInteractive','-Command','-'],'''_ServiceLassoCtlComplete -Words @('service-lassoctl','operator') -WordToComplete 'r'
$x=@(_ServiceLassoCtlComplete -Words @('service-lassoctl','--core-url') -WordToComplete ''); Write-Output "value:$($x.Count)"
$x=@(_ServiceLassoCtlComplete -Words @('service-lassoctl','service','--') -WordToComplete ''); Write-Output "after:$($x.Count)"
''','run\nvalue:0\nafter:0\n')}
 for shell,(file,cmd,test,expected) in tests.items():
  if not shutil.which(shell):print('SKIP unavailable shell:',shell);continue
  executable=shutil.which(shell);cmd[0]=executable
  r=subprocess.run(cmd,input=(assets/file).read_text()+'\n'+test,text=True,capture_output=True,env={'HOME':str(home),'ZDOTDIR':str(home),'PATH':'/usr/bin:/bin','TERM':'dumb'},timeout=15)
  assert r.returncode==0 and r.stdout.replace('\r\n','\n')==expected,(shell,r.returncode,r.stdout,r.stderr)
  assert not (home/'.zcompdump').exists()
  count+=1
print('PASS',count,'actual static shell helper trials')
