param([Parameter(Mandatory=$true)][string]$ProjectPath,[string]$TaskName='Zhizhu Knowledge Assistant')
$ErrorActionPreference='Stop'
$project=(Resolve-Path -LiteralPath $ProjectPath).Path
$entry=Join-Path $project 'server.mjs'
$envFile=Join-Path $project '.env'
if(!(Test-Path -LiteralPath $entry) -or !(Test-Path -LiteralPath $envFile)){throw 'server.mjs and .env are required'}
$node=Join-Path $project 'runtime/node.exe'
if(!(Test-Path -LiteralPath $node)){$node=(Get-Command node -ErrorAction Stop).Source}
# Register only when the operator explicitly runs this script as the intended dedicated account.
# S4U runs without storing a password; use local disks (no authenticated SMB shares).
$user=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name
if(Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue){throw 'Task already exists; inspect it before changing or removing it'}
$action=New-ScheduledTaskAction -Execute $node -Argument '--env-file=.env server.mjs' -WorkingDirectory $project
$trigger=New-ScheduledTaskTrigger -AtStartup
$principal=New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
Write-Output 'Task registered but not started. Check permissions, backup and HTTPS, then start it in Task Scheduler.'
