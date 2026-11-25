# Serves the web folder on http://127.0.0.1:8303 without caching (Web MIDI needs a secure context)
Start-Process 'http://127.0.0.1:8303'
python (Join-Path $PSScriptRoot 'serve.py')
