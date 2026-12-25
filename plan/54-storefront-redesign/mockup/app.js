/* Mockup only: sample data, no real checkout. */
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const AI={kitchen:'Kitchen',home:'Home',tech:'Tech',sport:'Sport',style:'Style'};
const SHOPS=['Apex Sellers','Copper & Pine','Field House Supply','Blue Door Goods','Northline'];
const HOME_SHOP={kitchen:1,home:3,tech:0,sport:2,style:4};
const SALE={60:35,76:20,102:25,146:30,89:30,46:20,50:25,134:20,162:30,45:35};
const by=id=>P.find(p=>p.id==id);
const price=p=>SALE[p.id]?Math.round(p.p*(1-SALE[p.id]/100)/100)*100-1:p.p;
const money=c=>'$'+(c/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const big=c=>{const[a,b]=money(c).split('.');return`<span class="price" aria-label="${a}.${b}"><span aria-hidden="true">${a}<sup>${b}</sup></span></span>`};
const day=n=>new Date(Date.now()+n*864e5).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});
const eta=p=>2+p.id%3;
const seller=p=>SHOPS[p.id%4==1?(HOME_SHOP[p.a]+2)%5:HOME_SHOP[p.a]];
const rate=p=>(4+(p.id*7%10)/10).toFixed(1);
const img=p=>`img/${p.id}.webp`;
const st={get(k,d){try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
const I={
 bag:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l1 13H4zM8.5 8V6.5a3.5 3.5 0 0 1 7 0V8"/></svg>',
 find:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>',
 plus:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
 x:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
 moon:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/></svg>',
 me:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1-4 4-6 7.500-6s6.5 2 7.5 6"/></svg>',
 truck:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M2 6h12v11H2zM14 10h4l4 4v3h-8z"/><circle cx="7" cy="18" r="2" fill="var(--paper)"/><circle cx="18" cy="18" r="2" fill="var(--paper)"/></svg>',
 back:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12H8"/></svg>',
 chat:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11h-9l-5 4v-4H4z"/></svg>'};
const LOGO=`<svg viewBox="0 0 30 30" aria-hidden="true"><path fill="#ffcf3f" d="M0 0h10v30H0z"/><path fill="#8fd6b3" d="M10 0h10v30H10z"/><path fill="#ff9166" d="M20 0h10v30H20z"/><path d="M8 12h14l1 11H7zM11.5 12v-1.5a3.5 3.5 0 0 1 7 0V12" fill="none" stroke="#0d1f2b" stroke-width="2.2" stroke-linejoin="round"/></svg>Shopnetic`;
if(st.get('sn-dark',false))document.documentElement.dataset.theme='dark';

/* cart: [{id,q,s,c}] */
let cart=st.get('sn-cart',null)??[{id:53,q:1},{id:51,q:1},{id:134,q:2}];
const cost=l=>l.c??price(by(l.id)),who=l=>l.s??seller(by(l.id));
const count=()=>cart.reduce((n,l)=>n+l.q,0),total=()=>cart.reduce((n,l)=>n+l.q*cost(l),0);
function save(){st.set('sn-cart',cart);paint();document.dispatchEvent(new Event('cart'))}
function put(id,q=1,s,c){const l=cart.find(l=>l.id==id&&(l.s??'')==(s??''));l?l.q+=q:cart.push({id,q,...(s?{s,c}:{})});save()}
function setq(i,q){q<1?cart.splice(i,1):cart[i].q=q;save()}
const line=(l,i)=>{const p=by(l.id);return`<li class="ln a-${p.a}"><a class="im" href="product.html?id=${p.id}"><img src="${img(p)}" alt=""></a><div class="tx2"><b>${p.t}</b><span class="soft">${who(l)}</span><div class="bt"><span class="qty"><button data-q="${i},${l.q-1}" aria-label="${l.q>1?'One fewer':'Remove'} ${p.t}">−</button><span>${l.q}</span><button data-q="${i},${l.q+1}" aria-label="One more ${p.t}">+</button></span>${big(cost(l)*l.q)}</div></div></li>`};
function paint(){
 $$('.cartb .n').forEach(e=>e.textContent=count());
 $('#bag .ls').innerHTML=cart.length?`<ul>${cart.map(line).join('')}</ul>`:'<p style="padding:24px">Your cart is empty. Add something and it shows up here.</p>';
 $('#bag .ft').innerHTML=cart.length?`<div style="display:flex;justify-content:space-between;align-items:end"><span>Subtotal</span><span style="font-size:2.2rem">${big(total())}</span></div><a class="btn" href="checkout.html">Check out</a><a class="btn line" href="cart.html">View cart</a>`:'<a class="btn" href="index.html">Start shopping</a>';
}
function fly(from){
 const b=$('.cartb');if(!from||matchMedia('(prefers-reduced-motion:reduce)').matches)return;
 const a=from.getBoundingClientRect(),z=b.getBoundingClientRect(),c=from.cloneNode();c.removeAttribute('style');c.className='fly';
 Object.assign(c.style,{left:a.left+'px',top:a.top+'px',width:a.width+'px',height:a.height+'px'});document.body.append(c);
 const dx=z.left+z.width/2-a.left-a.width/2,dy=z.top+z.height/2-a.top-a.height/2;
 c.animate([{transform:'none'},{transform:`translate(${dx*.45}px,${dy*.7-60}px) scale(.55) rotate(-8deg)`,offset:.5},{transform:`translate(${dx}px,${dy}px) scale(.06)`,opacity:.7}],{duration:650,easing:'cubic-bezier(.4,0,.3,1)'}).onfinish=()=>{c.remove();b.classList.add('bump');setTimeout(()=>b.classList.remove('bump'),460)};
}
function tile(p,o={}){const s=SALE[p.id];return`<article class="tile a-${p.a} ${o.c??''}" style="--t:${o.t??[0,26,12,38][p.id%4]}%">${s?`<span class="off">${s}% off</span>`:''}<div class="im"><img src="${img(p)}" alt="" loading="lazy"></div><h3 class="tt" style="font-stretch:inherit"><a href="product.html?id=${p.id}">${p.t}</a></h3><p class="meta">${o.m??`${rate(p)} ★ &nbsp;${seller(p)}`}</p>${o.x??''}<div class="row"><div>${s?`<span class="was">${money(p.p)}</span><br>`:''}${big(price(p))}</div><button class="add" data-add="${p.id}" aria-label="Add ${p.t} to cart">${I.plus}</button></div></article>`}

/* frame */
const here=document.body.dataset.a||'';
document.body.insertAdjacentHTML('afterbegin',`<a class="sr" href="#main">Skip to content</a>
<header class="top"><a class="logo" href="index.html">${LOGO}</a>
<button class="find" data-open="sea">${I.find}<span>Search products and shops</span><kbd>/</kbd></button>
<div class="acts"><button class="ic hide" id="th" aria-label="Switch light or dark">${I.moon}</button><button class="ic hide" aria-label="Account">${I.me}</button><button class="cartb" data-open="bag">${I.bag.replace('<svg','<svg width="20"')}<span class="w">Cart</span><span class="n"></span></button></div></header>
<nav class="aisles" aria-label="Departments">${Object.entries(AI).map(([k,v])=>`<a class="a-${k}" href="category.html?a=${k}" ${here==k?'aria-current="page"':''}>${v}</a>`).join('')}<a href="sale.html" ${here=='sale'?'aria-current="page"':''}>Flash sale</a></nav>`);
document.body.insertAdjacentHTML('beforeend',`<footer><a class="logo" href="index.html">${LOGO}</a>
<div><b>Shop</b><ul>${Object.entries(AI).map(([k,v])=>`<li><a href="category.html?a=${k}">${v}</a></li>`).join('')}</ul></div>
<div><b>Help</b><ul><li><a href="#">Track an order</a></li><li><a href="#">Start a return</a></li><li><a href="#">Message a seller</a></li></ul></div>
<div><b>Sell</b><ul><li><a href="#">Open a shop</a></li><li><a href="#">Seller sign in</a></li></ul></div></footer>
<dialog id="sea" aria-label="Search"><form method="dialog"><input type="text" placeholder="What are you looking for?" aria-label="Search" autocomplete="off"><button class="ic x" aria-label="Close search">${I.x}</button></form><div class="hits" aria-live="polite"></div></dialog>
<dialog id="bag" aria-label="Cart"><header><h2 style="font-size:1.7rem">Your cart</h2><button class="ic x" data-close aria-label="Close cart">${I.x}</button></header><div class="ls"></div><div class="ft"></div></dialog>`);
paint();
function hits(q){q=q.trim().toLowerCase();const r=(q?P.filter(p=>(p.t+' '+(p.b??'')+' '+AI[p.a]+' '+seller(p)).toLowerCase().includes(q)):[60,100,90,13,145,163].map(by)).slice(0,12);
 $('#sea .hits').innerHTML=r.length?r.map(p=>`<a class="hit a-${p.a}" href="product.html?id=${p.id}"><img src="${img(p)}" alt=""><span>${p.t}</span>${big(price(p))}</a>`).join(''):`<p class="none">Nothing matches “${q.replace(/[<&]/g,'')}”. Try a shorter word, like “watch” or “pan”.</p>`}
const open=id=>{if(id=='sea'){$('#sea input').value='';hits('')}$('#'+id).showModal();if(id=='sea')$('#sea input').focus()};
$('#sea input').addEventListener('input',e=>hits(e.target.value));
$('#sea form').addEventListener('submit',e=>{if(e.submitter&&!e.submitter.matches('.x'))e.preventDefault()});
$('#sea input').addEventListener('keydown',e=>{if(e.key=='Enter'){e.preventDefault();$('#sea .hit')?.click()}});
$$('dialog').forEach(d=>d.addEventListener('click',e=>{if(e.target==d)d.close()}));
document.addEventListener('keydown',e=>{if(e.key=='/'&&!e.target.matches('input,select')&&!$('dialog[open]')){e.preventDefault();open('sea')}});
$('#th').onclick=()=>{const d=document.documentElement,on=d.dataset.theme!='dark';on?d.dataset.theme='dark':delete d.dataset.theme;st.set('sn-dark',on)};
document.addEventListener('click',e=>{
 const t=e.target.closest('[data-open],[data-close],[data-add],[data-q],a[href^="product.html"]');if(!t)return;
 if(t.dataset.open)open(t.dataset.open);
 else if('close'in t.dataset)t.closest('dialog').close();
 else if(t.dataset.add){put(+t.dataset.add);fly(t.closest('.tile')?.querySelector('.im img'));t.textContent='✓';setTimeout(()=>t.innerHTML=I.plus,1200)}
 else if(t.dataset.q){const[i,q]=t.dataset.q.split(',').map(Number);setq(i,q)}
 else{const m=(t.closest('.tile')??t).querySelector('img');if(m)m.style.viewTransitionName='hero'}
});
function clock(el){const f=()=>{const n=new Date(),z=new Date(n);z.setHours(24,0,0,0);let s=Math.floor((z-n)/1e3);const p=v=>String(v).padStart(2,'0');el.innerHTML=`<div>${p(s/3600|0)}<small>hr</small></div><div>${p((s%3600)/60|0)}<small>min</small></div><div>${p(s%60)}<small>sec</small></div>`};f();setInterval(f,1e3)}
$$('.clock').forEach(clock);
const claimed=p=>20+p.id*13%70;
const saleTile=(p,c)=>tile(p,{c,m:`${claimed(p)}% claimed`,x:`<div class="bar" aria-hidden="true"><i style="width:${claimed(p)}%"></i></div>`});
