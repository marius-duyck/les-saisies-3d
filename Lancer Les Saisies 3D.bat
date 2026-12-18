@echo off
rem Double-cliquez sur ce fichier pour lancer l'app sous Windows (Python 3 requis).
cd /d "%~dp0"
python serve.py || py serve.py
pause
