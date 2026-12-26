// Stickman 2D disegnato su canvas (contorno nero, testa bianca), poi messo nel mondo 3D come sagoma
export function man(o={}){const c=document.createElement('canvas');c.width=420;c.height=660;const g=c.getContext('2d');g.scale(.6,.6);const _=0;
 const K='#15181c',L=(p,w=17,col=K)=>{g.strokeStyle=col;g.lineWidth=w;g.lineCap=g.lineJoin='round';g.beginPath();p.forEach((q,i)=>i?(q.length>2?g.quadraticCurveTo(...q):g.lineTo(...q)):g.moveTo(...q));g.stroke()};
 g.translate(350,0);
 const A=o.arms||[[[-70,560],[-150,640,-120,740]],[[70,560],[150,640,120,740]]],G=o.legs||[[[-34,800],[-60,900,-52,1040],[-92,1044]],[[34,800],[60,900,52,1040],[92,1044]]];
 G.forEach(l=>L(l));A.filter((_,i)=>i===0||!o.armFront).forEach(a=>L(a));
 // corpo: felpa
 g.fillStyle=o.shirt||'#3ee6a3';g.strokeStyle=K;g.lineWidth=13;g.beginPath();g.moveTo(-72,520);g.quadraticCurveTo(0,480,72,520);g.quadraticCurveTo(98,680,78,822);g.quadraticCurveTo(0,850,-78,822);g.quadraticCurveTo(-98,680,-72,520);g.fill();
 g.save();g.clip();g.fillStyle='rgba(0,0,0,.16)';g.beginPath();g.ellipse(95,690,70,220,.1,0,7);g.fill();g.restore();g.strokeStyle=K;g.lineWidth=13;g.beginPath();g.moveTo(-72,520);g.quadraticCurveTo(0,480,72,520);g.quadraticCurveTo(98,680,78,822);g.quadraticCurveTo(0,850,-78,822);g.quadraticCurveTo(-98,680,-72,520);g.stroke();
 if(o.pocket!==false){L([[-34,745],[34,745]],8);L([[-34,745],[-50,800]],8);L([[34,745],[50,800]],8)}
 if(o.badge){g.fillStyle='#fff';g.beginPath();g.moveTo(-30,590);g.lineTo(0,576);g.lineTo(30,590);g.lineTo(30,622);g.quadraticCurveTo(28,655,0,668);g.quadraticCurveTo(-28,655,-30,622);g.fill();L([[-13,622],[-2,635],[16,606]],9,'#0b7a50')}
 // testa

 const H=o.hat,sh=(col,f,w=12)=>{g.fillStyle=col;g.strokeStyle=K;g.lineWidth=w;g.beginPath();f();g.closePath();g.fill();g.stroke()};
 if(H==='long')sh('#6b3f2a',()=>{g.moveTo(-190,560);g.quadraticCurveTo(-250,90,0,110);g.quadraticCurveTo(250,90,190,560);g.quadraticCurveTo(120,590,100,480);g.lineTo(-100,480);g.quadraticCurveTo(-120,590,-190,560)});
 if(H==='granny')sh('#d9dde3',()=>{g.ellipse(0,120,74,62,0,0,7)});
 if(H==='hood')sh('#20242d',()=>{g.moveTo(-150,560);g.quadraticCurveTo(-270,60,0,84);g.quadraticCurveTo(270,60,150,560)});
 if(H==='robot'){L([[0,150],[0,84]],12);sh('#ff5a6a',()=>g.arc(0,74,22,0,7),10);for(const x of[-196,196])sh('#8fa3c7',()=>g.roundRect(x-24,285,48,90,14))}
 if(H==='robot'){sh('#dfe8f5',()=>g.roundRect(-176,150,352,350,70),14);sh('#fdfdfb',()=>g.roundRect(-138,215,276,240,54),9)}else{
 g.fillStyle='#fdfdfb';g.lineWidth=14;g.strokeStyle=K;g.beginPath();g.ellipse(0,330,172,188,0,0,7);g.fill();g.save();g.clip();g.fillStyle='rgba(70,90,120,.17)';g.beginPath();g.ellipse(-28,308,178,196,0,0,7);g.rect(400,-100,-900,900);g.fill('evenodd');g.restore();g.strokeStyle=K;g.lineWidth=14;g.beginPath();g.ellipse(0,330,172,188,0,0,7);g.stroke();
 }
 const dx=o.look||0,e=o.eye||'normal';
 for(const s of[-1,1]){const x=s*62+dx,y=330;if(e==='happy')L([[x-28,y+8],[x,y-26,x+28,y+8]],12);else{g.fillStyle='#fff';g.lineWidth=9;g.beginPath();g.ellipse(x,y,37,e==='sly'?26:43,0,0,7);g.fill();g.stroke();g.fillStyle=K;g.beginPath();g.arc(x+dx*.35,y+2,15,0,7);g.fill()}
  if(e==='sly')L([[x-44,y-(s>0?16:40)],[x+44,y-(s>0?40:16)]],14);if(e==='shock')L([[x-28,y-72],[x,y-86,x+28,y-72]],10)}
 const m=o.mouth||'smile';if(m==='smile'){L([[-46+dx,418],[dx,462,46+dx,418]],12)}if(m==='grin'){g.fillStyle='#fff';g.lineWidth=10;g.beginPath();g.moveTo(-62+dx,408);g.quadraticCurveTo(dx,428,62+dx,402);g.quadraticCurveTo(44+dx,470,dx,472);g.quadraticCurveTo(-46+dx,468,-62+dx,408);g.fill();g.stroke();L([[-54+dx,436],[56+dx,430]],6)}if(m==='o'){g.fillStyle='#702027';g.beginPath();g.ellipse(dx,440,24,32,0,0,7);g.fill();g.lineWidth=9;g.stroke()}
 if(o.hat==='beanie'){g.fillStyle='#22262e';g.strokeStyle=K;g.lineWidth=13;g.beginPath();g.moveTo(-172,262);g.quadraticCurveTo(-150,100,0,104);g.quadraticCurveTo(150,100,172,262);g.closePath();g.fill();g.stroke();g.fillStyle='#394150';g.beginPath();g.roundRect(-184,230,368,62,24);g.fill();g.stroke()}
 if(o.hat==='hair'){g.fillStyle='#e0702f';g.lineWidth=12;g.beginPath();g.moveTo(-164,262);g.quadraticCurveTo(-190,150,-70,128);g.quadraticCurveTo(-60,72,10,112);g.quadraticCurveTo(90,60,104,136);g.quadraticCurveTo(190,150,166,262);g.quadraticCurveTo(90,190,20,216);g.quadraticCurveTo(-80,170,-164,262);g.fill();g.stroke()}
 if(o.hat==='guard'){g.fillStyle='#0f3a2a';g.lineWidth=12;g.beginPath();g.moveTo(-178,236);g.quadraticCurveTo(-200,90,0,92);g.quadraticCurveTo(200,90,178,236);g.closePath();g.fill();g.stroke();g.fillStyle='#0a2219';g.beginPath();g.ellipse(18,244,196,32,-.03,0,7);g.fill();g.stroke();g.fillStyle='#3ee6a3';g.beginPath();g.moveTo(-32,130);g.lineTo(0,116);g.lineTo(32,130);g.lineTo(30,170);g.quadraticCurveTo(24,196,0,206);g.quadraticCurveTo(-24,196,-30,170);g.fill()}

 if(H==='long')sh('#6b3f2a',()=>{g.moveTo(-170,290);g.quadraticCurveTo(-190,120,0,124);g.quadraticCurveTo(190,120,170,290);g.quadraticCurveTo(90,240,40,190);g.quadraticCurveTo(-60,270,-170,290)});
 if(H==='granny'){sh('#d9dde3',()=>{g.moveTo(-168,280);g.quadraticCurveTo(-190,140,0,140);g.quadraticCurveTo(190,140,168,280);g.quadraticCurveTo(90,200,0,206);g.quadraticCurveTo(-90,200,-168,280)});for(const x of[-62,62]){g.strokeStyle='#a03a5a';g.lineWidth=11;g.beginPath();g.arc(x+dx,332,56,0,7);g.stroke()}}
 if(H==='hood'){g.strokeStyle='#2f3542';g.lineWidth=36;g.beginPath();g.ellipse(0,330,186,206,0,Math.PI*.86,Math.PI*2.14);g.stroke();g.strokeStyle=K;g.lineWidth=8;g.beginPath();g.ellipse(0,330,206,226,0,Math.PI*.86,Math.PI*2.14);g.stroke()}
 if(H==='slick')sh(o.hair||'#1d1f27',()=>{g.moveTo(-172,300);g.quadraticCurveTo(-196,110,10,116);g.quadraticCurveTo(196,110,172,300);g.quadraticCurveTo(150,216,60,204);g.quadraticCurveTo(-60,236,-120,214);g.quadraticCurveTo(-158,240,-172,300)});
 if(o.stache)sh('#1d1f27',()=>{g.moveTo(dx,392);g.quadraticCurveTo(50+dx,374,84+dx,404);g.quadraticCurveTo(40+dx,420,dx,404);g.quadraticCurveTo(-40+dx,420,-84+dx,404);g.quadraticCurveTo(-50+dx,374,dx,392)},6);
 if(o.bow)sh('#e2384d',()=>{g.moveTo(0,540);g.lineTo(-52,512);g.lineTo(-52,570);g.lineTo(0,540);g.lineTo(52,512);g.lineTo(52,570)},9);
 if(o.armFront)L(A[1]);if(o.prop)o.prop(g,L);return c}

export function keyman(o={}){const c=document.createElement('canvas');c.width=420;c.height=660;const g=c.getContext('2d');g.scale(.6,.6);const _=0,K='#15181c',L=(p,w=17,col=K)=>{g.strokeStyle=col;g.lineWidth=w;g.lineCap=g.lineJoin='round';g.beginPath();p.forEach((q,i)=>i?(q.length>2?g.quadraticCurveTo(...q):g.lineTo(...q)):g.moveTo(...q));g.stroke()};g.translate(350,0);
 const col=o.col||'#ffc93c';(o.legs||[[[-20,860],[-52,940,-46,1040],[-86,1044]],[[20,860],[52,940,46,1040],[86,1044]]]).forEach(l=>L(l));
 g.lineJoin='round';g.fillStyle=col;g.strokeStyle=K;g.lineWidth=15;g.beginPath();g.moveTo(-34,470);g.lineTo(-34,880);g.lineTo(34,880);g.lineTo(34,840);g.lineTo(92,840);g.lineTo(92,790);g.lineTo(34,790);g.lineTo(34,740);g.lineTo(74,740);g.lineTo(74,694);g.lineTo(34,694);g.lineTo(34,470);g.closePath();g.fill();g.stroke();
 g.beginPath();g.ellipse(0,310,196,196,0,0,7);g.fill();g.stroke();g.fillStyle='rgba(255,255,255,.35)';g.beginPath();g.ellipse(-70,220,60,34,-.7,0,7);g.fill();
 (o.arms||[]).forEach(a=>L(a));const dx=o.look||0;for(const s of[-1,1]){g.fillStyle='#fff';g.strokeStyle=K;g.lineWidth=9;g.beginPath();g.ellipse(s*62+dx,300,40,46,0,0,7);g.fill();g.stroke();g.fillStyle=K;g.beginPath();g.arc(s*62+dx*1.4,304,17,0,7);g.fill();if(o.eye==='sly')L([[s*62+dx-46,300-(s>0?18:44)],[s*62+dx+46,300-(s>0?44:18)]],14)}
 if(o.mouth==='o'){g.fillStyle='#702027';g.beginPath();g.ellipse(dx,406,24,30,0,0,7);g.fill();g.stroke()}else if(o.mouth==='grin'){g.fillStyle='#fff';g.beginPath();g.moveTo(-66+dx,376);g.quadraticCurveTo(dx,396,66+dx,376);g.quadraticCurveTo(40+dx,446,dx,446);g.quadraticCurveTo(-40+dx,446,-66+dx,376);g.fill();g.lineWidth=10;g.stroke()}else L([[-44+dx,384],[dx,424,44+dx,384]],12);
 if(o.tag){g.fillStyle='#fff';g.lineWidth=9;g.beginPath();g.roundRect(-76,520,152,66,12);g.fill();g.stroke();g.fillStyle=K;g.font='900 44px Vw';g.textAlign='center';g.fillText(o.tag,0,569)}return c}
export function cat(o={}){const c=document.createElement('canvas');c.width=420;c.height=660;const g=c.getContext('2d');g.scale(.6,.6);const _=0,K='#15181c';g.translate(350,0);g.lineJoin=g.lineCap='round';const S=(col,f,w=14)=>{g.fillStyle=col;g.strokeStyle=K;g.lineWidth=w;g.beginPath();f();g.fill();g.stroke()};
 g.strokeStyle=K;g.lineWidth=46;g.beginPath();g.moveTo(130,960);g.quadraticCurveTo(300,900,250,740+(o.tail||0));g.stroke();g.strokeStyle='#f2a03d';g.lineWidth=24;g.stroke();
 S('#f2a03d',()=>g.ellipse(0,880,150,170,0,0,7));S('#fff2dc',()=>g.ellipse(0,920,80,110,0,0,7),0.1);for(const x of[-70,70])S('#f2a03d',()=>g.ellipse(x,1025,44,24,0,0,7));
 for(const s of[-1,1])S('#f2a03d',()=>{g.moveTo(s*150,640);g.lineTo(s*150,470);g.lineTo(s*50,540);g.closePath()});S('#f2a03d',()=>g.ellipse(0,650,176,140,0,0,7));for(const s of[-1,1]){S('#fff',()=>g.ellipse(s*66,640,36,40,0,0,7),9);g.fillStyle=K;g.beginPath();g.ellipse(s*66+(o.look||0),642,o.sly?9:15,24,0,0,7);g.fill()}
 S('#ff8d93',()=>{g.moveTo(-14,690);g.lineTo(14,690);g.lineTo(0,708);g.closePath()},6);g.lineWidth=8;g.beginPath();g.moveTo(-34,716);g.quadraticCurveTo(-16,740,0,712);g.quadraticCurveTo(16,740,34,716);for(const s of[-1,1])for(const y of[690,716]){g.moveTo(s*110,y);g.lineTo(s*220,y+(y-700)*.8)}g.stroke();return c}
