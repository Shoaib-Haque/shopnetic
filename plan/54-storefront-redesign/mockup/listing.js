/* One listing for departments, subcategories, search and the "View all" pages. Mockup only. */
{
const U=new URLSearchParams(location.search),search=location.pathname.endsWith('search.html');
let a=AI[U.get('a')]?U.get('a'):search?'':'kitchen',s=a&&SUB[a][U.get('s')]?U.get('s'):'';
const q=(U.get('q')??'').trim(),v=U.get('v')??'',safe=q.replace(/[<&"]/g,'');
const T={kitchen:'Pans, blades and gadgets that earn their drawer space.',home:'Furniture, lighting and plants for the rooms you live in.',tech:'Phones, audio and screens, all new and ready to ship.',sport:'Everything you need to get a game going.',style:'Shoes, bags, clothes and watches from independent shops.'};
const PICS={kitchen:[70,60,53],home:[46,13,45],tech:[98,100,117],sport:[134,133,145],style:[163,186,90]};
const BAN={kitchen:['Baking weekend','Rolling pins, whisks and spatulas in one place.','Baking',75],tech:['New ears for the commute','Five ways to hear less of the train.','Audio',99],style:['One bag for everything','From desk to dinner.','Bags',162]};
const VIEW={new:['New arrivals',NEW],deals:['Top deals',[...Object.keys(DEAL),...Object.keys(SALE)]],trend:['Trending now',TREND],all:['All products',P.map(p=>p.id)]};
const POOL=search?(q?find(q):(VIEW[v]??VIEW.all)[1].map(by)):P.filter(p=>p.a==a);
const title=search?(q?`“${safe}”`:(VIEW[v]??VIEW.all)[0]):s||AI[a];document.title=title.replace(/[“”]/g,'')+' · Shopnetic';
if(!search)$(`.aisles .a-${a}`).setAttribute('aria-current','page');
else $$('.aisles a').find(x=>v&&x.href.endsWith('?v='+v))?.setAttribute('aria-current','page');
const link=(k,n)=>search?'':`category.html?a=${k}${n?'&s='+encodeURIComponent(n):''}`;
const crumb=search?[['Home','index.html'],[q?'Search':title]]:[['Home','index.html'],...(s?[[AI[a],link(a)],[s]]:[[AI[a]]])];
const ban=!search&&!s&&BAN[a];
$('#main').innerHTML=`<section class="lead ${a&&!search?'a-'+a:'quiet'} ${s||search?'slim':''}"><div><nav class="crumb" aria-label="Breadcrumb">${crumb.map(([n,h])=>h?`<a href="${h}">${n}</a>`:`<span aria-current="page">${n}</span>`).join('')}</nav>${!search&&!s?`<p>${T[a]}</p>`:q?'<p>Results for</p>':''}<h1>${title}</h1></div>${!search&&!s?`<div class="stack" aria-hidden="true">${PICS[a].map(i=>`<img src="img/${i}.webp" alt="">`).join('')}</div>`:''}</section>
${ban?`<a class="ban a-${a}" href="${link(a,ban[2])}"><div><p class="tag">Picked by our team</p><h2>${ban[0]}</h2><p>${ban[1]}</p><span class="tx">Shop ${ban[2].toLowerCase()}</span></div><img src="img/${ban[3]}.webp" alt=""></a>`:''}
${!search&&!s?railOf('Best sellers in '+AI[a],'',[...POOL].sort((x,y)=>x.id*31%17-y.id*31%17).slice(0,8).map(p=>p.id),''):''}
<div class="list"><aside aria-label="Filters"></aside><section aria-label="Products"><div class="bar2"><button class="chip" id="fb">Filters</button><span id="n" aria-live="polite"></span><span id="ac"></span><label class="sp" for="so">Sort by</label><select class="chip" id="so"><option value="pick">Featured</option><option value="top">Top rated</option><option value="lo">Price: low to high</option><option value="hi">Price: high to low</option><option value="new">Newest</option></select></div><div class="quilt"></div><div id="more"></div></section></div><div id="pop"></div><dialog id="fd" aria-label="Filters"><header><h2 style="font-size:1.5rem">Filters</h2><button class="ic x" data-close aria-label="Close filters">${I.x}</button></header><div class="ls"></div><div class="ft"><button class="btn" data-close></button></div></dialog>`;
const f={stock:false,digital:false,top:0,brands:new Set,lo:'',hi:''};let so='pick',shown=8,busy=false;
const TEST={stock:p=>!f.stock||inStock(p),digital:p=>!f.digital,top:p=>rate(p)>=f.top,brands:p=>!f.brands.size||f.brands.has(p.b),price:p=>(f.lo===''||price(p)>=f.lo*100)&&(f.hi===''||price(p)<=f.hi*100),dep:p=>(!a||p.a==a)&&(!s||subOf(p)==s)};
/* counts always show what you would get after the click */
const pass=skip=>POOL.filter(p=>Object.entries(TEST).every(([k,t])=>k==skip||t(p)));
function panel(id){
 const d=pass('dep'),br={};pass('brands').forEach(p=>br[p.b]=(br[p.b]??0)+1);f.brands.forEach(b=>br[b]??=0);
 const row=(k,n,c,cur,sub)=>`<li class="${sub?'sub':''}">${search?`<button data-dep="${k}|${sub?n:''}" ${cur?'aria-current="true"':''}>`:`<a href="${link(k,sub?n:'')}" ${cur?'aria-current="page"':''}>`}${sub?'':`<i class="a-${k}"></i>`}${sub?n:AI[k]} <small>${c}</small>${search?'</button>':'</a>'}</li>`;
 const deps=Object.keys(AI).filter(k=>search?d.some(p=>p.a==k)||k==a:k==a);
 return`<section><h3>Department</h3><ul class="dep">${search?(a?`<li><button data-dep="|">‹ All departments</button></li>`:''):`<li><a href="search.html?v=all">‹ All departments</a></li>`}${(search&&a?[a]:deps).map(k=>row(k,'',d.filter(p=>p.a==k).length,k==a&&!s)+(k==a?Object.keys(SUB[k]).map(n=>[n,d.filter(p=>p.a==k&&subOf(p)==n).length]).filter(([n,c])=>c||n==s).map(([n,c])=>row(k,n,c,n==s,1)).join(''):'')).join('')}</ul></section>
 <section><h3>Availability</h3><label><input type="checkbox" data-f="stock" ${f.stock?'checked':''}>In stock only</label><label><input type="checkbox" data-f="digital" ${f.digital?'checked':''}>Digital only</label></section>
 <section><h3>Rating</h3>${[[0,'Any rating'],[4.5,'4.5 ★ and up'],[4.2,'4.2 ★ and up']].map(([x,n])=>`<label><input type="radio" name="${id}r" data-r="${x}" ${f.top==x?'checked':''}>${n}</label>`).join('')}</section>
 <section><h3>Brands</h3>${Object.entries(br).sort((x,y)=>y[1]-x[1]).slice(0,8).map(([b,c])=>`<label><input type="checkbox" data-b="${b}" ${f.brands.has(b)?'checked':''}>${b} <small>${c}</small></label>`).join('')}</section>
 <section><h3>Price</h3><form class="pf"><input inputmode="numeric" aria-label="Lowest price" placeholder="$ Min" value="${f.lo}"><input inputmode="numeric" aria-label="Highest price" placeholder="$ Max" value="${f.hi}"><button class="chip">Go</button></form></section>`}
function draw(){
 let r=pass();const c={lo:(x,y)=>price(x)-price(y),hi:(x,y)=>price(y)-price(x),top:(x,y)=>rate(y)-rate(x),new:(x,y)=>y.id-x.id}[so];if(c)r=[...r].sort(c);
 const active=[f.stock&&['stock','In stock'],f.digital&&['digital','Digital only'],f.top&&['top',f.top+' ★ and up'],...[...f.brands].map(b=>['b:'+b,b]),(f.lo!==''||f.hi!=='')&&['price',f.lo!==''&&f.hi!==''?`$${f.lo} to $${f.hi}`:f.lo!==''?`From $${f.lo}`:`Up to $${f.hi}`]].filter(Boolean);
 $('.list').classList.toggle('none',!POOL.length);$('.list>aside').innerHTML=panel('d');$('#fd .ls').innerHTML=panel('m');$('#fd .ft .btn').textContent=`Show ${r.length} ${r.length==1?'product':'products'}`;
 $('#fb').textContent=active.length?`Filters (${active.length})`:'Filters';
 $('#n').textContent=r.length?`${Math.min(shown,r.length)} of ${r.length} products`:'No products';
 $('#ac').innerHTML=active.map(([k,n])=>`<button class="chip on1" data-off="${k}" aria-label="Remove filter ${n}">${n} ${I.x}</button>`).join('')+(active.length?'<button class="tx" data-off="*">Clear all</button>':'');
 const plain=so=='pick'&&!active.length&&!search&&r.length>8;
 const t=r.slice(0,shown).map((p,i)=>tile(p,{c:plain?['tall','','','','','wide'][i]??'':'',t:[0,30,14,44,8,22,38][i%7]}));
 if(search&&q&&r.length>6)t.splice(6,0,`<div class="ins">${railOf('Often bought with these','',P.filter(p=>!r.includes(p)&&r.some(x=>x.a==p.a)).concat(P.filter(p=>!r.includes(p)&&!r.some(x=>x.a==p.a))).slice(0,8).map(p=>p.id),'')}</div>`);
 $('.quilt').innerHTML=r.length?t.join(''):`<div class="nil"><h2>${active.length||a?'No products match all of those':`Nothing matches “${safe}”`}</h2><p>${active.length||a?'Take one filter off to see more.':'Check the spelling, or try a shorter word.'}</p>${active.length?'<button class="btn" data-off="*">Clear filters</button>':'<button class="btn" data-open="sea">Search again</button>'}</div>`;
 $('#more').innerHTML=shown<r.length?`<div class="sk quilt">${'<div></div>'.repeat(4)}</div><p><button class="btn line" id="mb">Show more</button></p>`:r.length>8?'<p class="soft">That is everything.</p>':'';
 $('#mb')?.addEventListener('click',more);
 $('#pop').innerHTML=r.length?'':railOf('Popular right now','',TREND,'search.html?v=trend');
}
function more(){if(busy||shown>=pass().length)return;busy=true;$('#more').classList.add('ld');setTimeout(()=>{shown+=8;busy=false;$('#more').classList.remove('ld');draw()},650)}
/* loads the next products shortly before you reach the end; the button is there for keyboards */
addEventListener('scroll',()=>{if($('#more').getBoundingClientRect().top<innerHeight+80&&scrollY>200)more()},{passive:true});
const reset=()=>{shown=8;draw()};
document.addEventListener('change',e=>{const t=e.target,d=t.dataset,box=t.closest('aside,#fd');if(t.id=='so'){so=t.value;return reset()}if(!box)return;let sel;if(d.f){f[d.f]=t.checked;sel=`[data-f="${d.f}"]`}else if(d.r){f.top=+d.r;sel=`[data-r="${d.r}"]`}else if(d.b){t.checked?f.brands.add(d.b):f.brands.delete(d.b);sel=`[data-b="${d.b}"]`}else return;reset();box.querySelector(sel)?.focus({preventScroll:true})});
document.addEventListener('submit',e=>{if(!e.target.matches('.pf'))return;e.preventDefault();const[x,y]=[...e.target.querySelectorAll('input')].map(i=>i.value.replace(/[^\d.]/g,''));f.lo=x;f.hi=y;reset()});
document.addEventListener('click',e=>{const o=e.target.closest('[data-off]')?.dataset.off,d=e.target.closest('[data-dep]')?.dataset.dep;
 if(o){if(o=='*'){f.stock=f.digital=false;f.top=0;f.brands.clear();f.lo=f.hi=''}else if(o=='price')f.lo=f.hi='';else if(o=='top')f.top=0;else if(o.startsWith('b:'))f.brands.delete(o.slice(2));else f[o]=false;reset()}
 if(d!==undefined){[a,s]=d.split('|');reset()}});
$('#fb').onclick=()=>$('#fd').showModal();$('#fd').addEventListener('click',e=>{if(e.target==e.currentTarget)e.currentTarget.close()});
draw();
}
