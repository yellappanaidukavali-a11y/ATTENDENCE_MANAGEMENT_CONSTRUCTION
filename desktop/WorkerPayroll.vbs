' WorkerPayroll desktop launcher (run by the "WorkerPayroll" desktop shortcut).
' 1. Starts the WorkerPayroll server hidden with Node if it is not already running.
' 2. Opens the app in its own window using Chrome or Edge (app mode), or the default browser.
' Optional switch for testing:  wscript WorkerPayroll.vbs /server-only
Option Explicit

Dim fso, shell, root, url, i
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
url = "http://localhost:3000/"

Function ServerUp()
  Dim http
  ServerUp = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  If Err.Number <> 0 Then
    Err.Clear
    Set http = CreateObject("MSXML2.XMLHTTP")
  End If
  If Err.Number <> 0 Then
    Err.Clear
    Exit Function
  End If
  http.setTimeouts 800, 800, 1200, 1200
  http.Open "GET", "http://127.0.0.1:3000/api/session", False
  http.Send
  If Err.Number = 0 Then
    If http.status = 200 Then ServerUp = True
  End If
  On Error GoTo 0
End Function

' Start the server (hidden) when it is not running, then wait until it answers (up to 20 seconds)
If Not ServerUp() Then
  shell.CurrentDirectory = root
  shell.Run "node server.js", 0, False
  For i = 1 To 40
    WScript.Sleep 500
    If ServerUp() Then Exit For
  Next
End If

If WScript.Arguments.Named.Exists("server-only") Then WScript.Quit 0

Function FindBrowser(p)
  If fso.FileExists(p) Then FindBrowser = p Else FindBrowser = ""
End Function

Dim pf, pf86, lad, browser
pf = shell.ExpandEnvironmentStrings("%ProgramFiles%")
pf86 = shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%")
lad = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")

' Prefer Chrome, then Edge, in app mode (no address bar / tabs, looks like a normal app window)
browser = FindBrowser(lad & "\Google\Chrome\Application\chrome.exe")
If browser = "" Then browser = FindBrowser(pf & "\Google\Chrome\Application\chrome.exe")
If browser = "" Then browser = FindBrowser(pf86 & "\Google\Chrome\Application\chrome.exe")
If browser = "" Then browser = FindBrowser(pf86 & "\Microsoft\Edge\Application\msedge.exe")
If browser = "" Then browser = FindBrowser(pf & "\Microsoft\Edge\Application\msedge.exe")

If browser <> "" Then
  shell.Run """" & browser & """ --app=" & url, 1, False
Else
  shell.Run url, 1, False
End If
