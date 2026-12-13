$ErrorActionPreference = 'Stop'
try {
    $path = $env:LINKER_ACL_FILE
    $policy = $env:LINKER_ACL_POLICY
    if ([string]::IsNullOrWhiteSpace($path) -or $policy -notin @('token','runtime','new-token')) { throw 'invalid' }
    $item = [IO.FileInfo]::new($path)
    if (-not $item.Exists -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'invalid' }
    $acl = [IO.File]::GetAccessControl($path)
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $me = $identity.User.Value
    if ($policy -eq 'new-token') {
        if ($item.Length -ne 0 -or $item.Name -notmatch '\.[a-f0-9]{24}\.tmp$') { throw 'staging' }
        # Newly created files may initially belong to the process token's
        # default owner group. Only normalize our exclusive empty staging file.
        if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin @($me, $identity.Owner.Value)) { throw 'owner' }
        $sid = $identity.User
        $restricted = [Security.AccessControl.FileSecurity]::new()
        $restricted.SetOwner($sid)
        $restricted.SetAccessRuleProtection($true, $false)
        $restricted.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))
        [IO.File]::SetAccessControl($path, $restricted)
        $acl = [IO.File]::GetAccessControl($path)
        $policy = 'token'
    }
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $me) { throw 'owner' }
    $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
    if ($null -eq $descriptor.DiscretionaryAcl) { throw 'null-dacl' }
    if ($policy -eq 'token' -and -not $acl.AreAccessRulesProtected) { throw 'inheritance' }
    $allowed = @($me)
    if ($policy -eq 'runtime') { $allowed += @('S-1-5-18','S-1-5-32-544') }
    $readable = $false
    foreach ($rule in $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -eq [Security.AccessControl.AccessControlType]::Allow) {
            if ($rule.IdentityReference.Value -notin $allowed) { throw 'extra-allow' }
            if ($policy -eq 'token' -and $rule.IsInherited) { throw 'inherited' }
            if ($rule.IdentityReference.Value -eq $me -and ($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::ReadData)) { $readable = $true }
        }
    }
    if (-not $readable) { throw 'read' }
    [Console]::WriteLine('{"ok":true}')
    exit 0
} catch {
    # No paths, identities, descriptors or file contents are printed.
    $reason = $_.Exception.Message
    if ($reason -notin @('invalid','owner','staging','null-dacl','inheritance','extra-allow','inherited','read')) {
        $reason = "powershell-line-$($_.InvocationInfo.ScriptLineNumber)"
    }
    [Console]::WriteLine('{"ok":false,"reason":"' + $reason + '"}')
    exit 1
}
