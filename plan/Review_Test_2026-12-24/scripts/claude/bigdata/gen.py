import subprocess, os, sys
C=os.environ['C']
def q(sql): return subprocess.run(['psql',C,'-At','-F','\t','-c',sql],capture_output=True,text=True,check=True).stdout.strip().splitlines()
REMAP={'id','order_id','sub_order_id','parcel_id','order_line_id','authorization_id','capture_id','checkout_session_id','split_from_id','replacement_of_line_id'}
NULLS={'replacement_of_return_id','campaign_entry_id','return_id'}
# table -> (alias join to reach plan p)
T=[('orders','order','x','join lr_plan p on p.old=x.id'),
   ('orders','sub_order','x','join lr_plan p on p.old=x.order_id'),
   ('orders','order_line','x','join orders.sub_order s on s.id=x.sub_order_id join lr_plan p on p.old=s.order_id'),
   ('orders','parcel','x','join orders.sub_order s on s.id=x.sub_order_id join lr_plan p on p.old=s.order_id'),
   ('orders','parcel_line','x','join orders.parcel pa on pa.id=x.parcel_id join orders.sub_order s on s.id=pa.sub_order_id join lr_plan p on p.old=s.order_id'),
   ('payment','authorization','x','join orders.sub_order s on s.id=x.sub_order_id join lr_plan p on p.old=s.order_id'),
   ('payment','capture','x','join orders.sub_order s on s.id=x.sub_order_id join lr_plan p on p.old=s.order_id'),
   ('payment','refund','x','join orders.sub_order s on s.id=x.sub_order_id join lr_plan p on p.old=s.order_id'),
   ('orders','order_event','x','join lr_plan p on p.old=x.order_id')]
out=[]
for s,t,a,j in T:
    cols=q(f"select column_name, udt_name, coalesce(character_maximum_length,0) from information_schema.columns where table_schema='{s}' and table_name='{t}' order by ordinal_position")
    uniq=set()
    for d in q(f"select indexdef from pg_indexes where schemaname='{s}' and tablename='{t}' and indexdef ilike '%unique%'"):
        inside=d[d.rindex('(')+1:d.rindex(')')]
        for c in inside.split(','): uniq.add(c.strip().strip('"'))
    names=[];exprs=[]
    for line in cols:
        c,u,ml=line.split('\t'); ml=int(ml); names.append(f'"{c}"'); x=f'{a}."{c}"'
        if c in NULLS: e='NULL'
        elif c=='account_id' and t=='order': e='p.acct'
        elif u=='uuid' and c in REMAP: e=f'lr_map({x},p.k)'
        elif u=='timestamptz': e=f'{x} - p.delta'
        elif c in uniq and u in ('varchar','text','bpchar'):
            e=f"case when {x} is null then null when length({x})+8<={ml or 999} then {x}||'-'||lpad(to_hex(p.k),7,'0') else left(md5({x}||p.k),{min(ml or 32,32)}) end"
        else: e=x
        exprs.append(e)
    out.append(f'insert into {s}."{t}" ({",".join(names)}) select {",".join(exprs)} from {s}."{t}" {a} {j} where p.k between :lo and :hi;')
open('clone.sql','w').write('\n'.join(out)+'\n')
print('\n'.join(o[:160] for o in out))
