#!/usr/bin/env python3
"""Passe l'appli à la version suivante : numéro affiché en bas + ?v=N sur tous les fichiers
(oblige le navigateur à recharger le code au lieu de garder l'ancienne version en cache).
Usage : python3 tools/version.py"""
import re, datetime, pathlib
R = pathlib.Path(__file__).resolve().parent.parent
fichiers = [R / 'index.html', *sorted((R / 'js').glob('*.js'))]
v = int(re.search(r"VERSION = '(\d+)", (R / 'js/app.js').read_text()).group(1)) + 1
from zoneinfo import ZoneInfo
quand = datetime.datetime.now(ZoneInfo('Europe/Paris')).strftime('%d/%m %H:%M')
for f in fichiers:
    s = f.read_text()
    s2 = re.sub(r"(\.(?:js|css))\?v=\d+", rf"\1?v={v}", s)
    s2 = re.sub(r"'\?v=\d+'", f"'?v={v}'", s2)
    s2 = re.sub(r"VERSION = '[^']*'", f"VERSION = '{v} · {quand}'", s2)
    if s2 != s:
        f.write_text(s2)
print(f"version {v} · {quand}")
