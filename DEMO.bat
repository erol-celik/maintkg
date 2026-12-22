@echo off
cd /d "%~dp0"
set PYTHONUTF8=1
where python >nul 2>nul && (python demo.py) || ("C:\TOOLS\Python\python.exe" demo.py)
pause
