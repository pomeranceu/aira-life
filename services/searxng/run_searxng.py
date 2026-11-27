"""Start the local SearXNG for AIRA's web_search on Windows (127.0.0.1:8888).

Usage: python run_searxng.py <install dir>   (holds searxng-master/ and settings.yml)
SearXNG itself is unmodified; pwd.py next to this file stands in for the Unix-only module it imports.
"""
import os
import runpy
import sys

root = os.path.abspath(sys.argv[1])
src = os.path.join(root, 'searxng-master')
os.environ.setdefault('SEARXNG_SETTINGS_PATH', os.path.join(root, 'settings.yml'))
sys.path.insert(1, src)  # sys.path[0] is this folder (the pwd stub)
os.chdir(src)
runpy.run_module('searx.webapp', run_name='__main__')
