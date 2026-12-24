import sys,re,html
s=sys.stdin.read()
s=re.sub(r'(?is)<(script|style|template)[^>]*>.*?</\1>',' ',s); s=re.sub(r'(?s)<[^>]+>',' ',s); s=re.sub(r'\s+',' ',html.unescape(s))
low=s.lower()
bad=[k for k in ["something went wrong","couldn't load","could not load","try again","you appear to be offline","you're offline","internal server error","application error","this page could not be found","404"] if k in low]
print(("err:"+"|".join(bad).replace(' ','_')) if bad else "ok", len(s))
