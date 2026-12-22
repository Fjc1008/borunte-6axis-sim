@echo off
setlocal
chcp 936 >nul 2>nul
title BRTIRXZ1005A 六轴协作机器人实训工作站 - 局域网课堂服务
pushd "%~dp0" >nul 2>nul

set "NODE_EXE="
if exist "%~dp0服务支持\node.exe" set "NODE_EXE=%~dp0服务支持\node.exe"
if not defined NODE_EXE if exist "%~dp0node.exe" set "NODE_EXE=%~dp0node.exe"
if not defined NODE_EXE for /f "delims=" %%I in ('where node.exe 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%~I"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_EXE if exist "C:\Program Files\nodejs\node.exe" set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if not defined NODE_EXE if exist "C:\Program Files (x86)\nodejs\node.exe" set "NODE_EXE=C:\Program Files (x86)\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if exist "C:\nodejs\node.exe" set "NODE_EXE=C:\nodejs\node.exe"
if not defined NODE_EXE if exist "D:\nodejs\node.exe" set "NODE_EXE=D:\nodejs\node.exe"
if not defined NODE_EXE if defined NVM_SYMLINK if exist "%NVM_SYMLINK%\node.exe" set "NODE_EXE=%NVM_SYMLINK%\node.exe"
if not defined NODE_EXE if exist "%USERPROFILE%\scoop\shims\node.exe" set "NODE_EXE=%USERPROFILE%\scoop\shims\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Volta\bin\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Volta\bin\node.exe"
if not defined NODE_EXE for /d %%D in ("C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime*") do if not defined NODE_EXE if exist "%%~D\dependencies\node\bin\node.exe" set "NODE_EXE=%%~D\dependencies\node\bin\node.exe"

if not defined NODE_EXE goto :NO_NODE

set "SERVER_JS="
if exist "服务支持\局域网服务.cjs" set "SERVER_JS=服务支持\局域网服务.cjs"
if not defined SERVER_JS if exist "局域网服务.cjs" set "SERVER_JS=局域网服务.cjs"
if not defined SERVER_JS for /r %%F in (*.cjs) do if not defined SERVER_JS set "SERVER_JS=%%~fF"
if not defined SERVER_JS goto :NO_SCRIPT

echo 运行环境：%NODE_EXE%
echo 正在启动局域网课堂服务，请勿关闭此窗口...
"%NODE_EXE%" "%SERVER_JS%"
if errorlevel 1 goto :RUN_ERR
goto :DONE

:NO_NODE
echo ====================================================================
echo 未检测到 Node.js 环境，已自动为您打开【单机免安装版 3D 课件】...
echo 提示：全部 3D 机械臂、直线点动、7 套范例、4 个拓展工位与自测均可直接使用；
echo       将便携版 node.exe 放入「服务支持」文件夹，或安装 Node.js 后重新运行，
echo       即可开启局域网扫码控屏与作业收集。
echo ====================================================================
set "HTML_FILE="
if exist "index.html" set "HTML_FILE=index.html"
if not defined HTML_FILE if exist "打开课件（免安装）.html" set "HTML_FILE=打开课件（免安装）.html"
if not defined HTML_FILE if exist "01_打开3D课件（免安装）.html" set "HTML_FILE=01_打开3D课件（免安装）.html"
if not defined HTML_FILE if exist "六轴结构与示教器.html" set "HTML_FILE=六轴结构与示教器.html"
if not defined HTML_FILE for %%F in (*.html) do if not defined HTML_FILE set "HTML_FILE=%%~nxF"
if not defined HTML_FILE goto :NO_HTML
start "" "%HTML_FILE%"
goto :DONE

:NO_SCRIPT
echo 未找到局域网服务脚本（服务支持\局域网服务.cjs），请确认已完整解压整个文件夹。
goto :DONE

:NO_HTML
echo 未找到课件 HTML 文件，请确认已完整解压整个文件夹。
goto :DONE

:RUN_ERR
echo.
echo 服务已停止或启动失败，请查看上方提示信息。

:DONE
popd >nul 2>nul
pause
