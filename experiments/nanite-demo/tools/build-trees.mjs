import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Street trees of Calle Calderon, shaped per species from the municipal inventory
// (tools/tree-inventory.json). Pines keep their original meshes.
// Textures: ambientCG LeafSet024 and Bark007, CC0 1.0.
// https://ambientcg.com/view?id=LeafSet024 https://ambientcg.com/view?id=Bark007
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const models = path.join(root, 'static/models');
const source = path.join(models, 'tree-textures');
for (const ext of ['bin', 'webp']) {
  const original = path.join(models, `decor.orig.${ext}`);
  if (!fs.existsSync(original)) fs.copyFileSync(path.join(models, `decor.${ext}`), original);
}
const input = fs.readFileSync(path.join(models, 'decor.orig.bin'));
const floatCount = input.readUInt32LE(0);
const vertices = new Float32Array(input.buffer, input.byteOffset + 8, floatCount);
const indices = new Uint32Array(input.buffer, input.byteOffset + 8 + floatCount * 4);
const treeLayers = new Set([1, 6, 7]);
// Broadleaf trunks are on layer 1.
const roots = [];
for (const layer of [1]) {
  const points = [];
  for (let i = 0; i < vertices.length; i += 12)
    if (Math.round(vertices[i + 11]) === layer && vertices[i + 1] < 1.4)
      points.push([vertices[i], vertices[i + 1], vertices[i + 2]]);
  const seen = new Uint8Array(points.length);
  for (let i = 0; i < points.length; i++) {
    if (seen[i]) continue;
    const queue = [i], group = [];
    seen[i] = 1;
    for (let q = 0; q < queue.length; q++) {
      const p = points[queue[q]];
      group.push(p);
      for (let j = 0; j < points.length; j++) {
        if (!seen[j] && Math.hypot(p[0] - points[j][0], p[2] - points[j][2]) < 0.7) {
          seen[j] = 1; queue.push(j);
        }
      }
    }
    if (group.length < 4) continue;
    roots.push({ x: group.reduce((s,p) => s+p[0],0)/group.length,
      y: Math.min(...group.map(p => p[1])), z: group.reduce((s,p) => s+p[2],0)/group.length,
      leaf: [], layer });
  }
}
roots.sort((a,b) => a.x-b.x || a.z-b.z);
for (let i=0; i<vertices.length; i+=12) {
  const l = Math.round(vertices[i+11]);
  if (![6,7].includes(l)) continue;
  let best, distance = Infinity;
  for (const tree of roots) {
    const d = Math.hypot(vertices[i]-tree.x, vertices[i+2]-tree.z);
    if (d < distance) { best=tree; distance=d; }
  }
  if (best && distance < 5) best.leaf.push([vertices[i],vertices[i+1],vertices[i+2]]);
}
const extra = [], newIndices = [];
let seed = 0x1742f3a5;
function random(){ seed ^= seed<<13; seed ^= seed>>>17; seed ^= seed<<5; return (seed>>>0)/4294967296; }
const norm = v => {const d=Math.hypot(...v)||1; return v.map(x=>x/d);};
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const add = (a,b) => a.map((v,i)=>v+b[i]);
const mul = (a,s) => a.map(v=>v*s);
function vertex(p,n,uv,tint,layer){extra.push(...p,...n,...uv,...tint,layer);return floatCount/12+extra.length/12-1;}
function triangle(a,b,c){newIndices.push(a,b,c);}
const BARK_METRES=1.1;
// Catmull-Rom through the control points, carrying one radius per point.
function spline(points,radii,steps){
  const path=[];
  for(let s=0;s<points.length-1;s++){
    const p0=points[Math.max(0,s-1)],p1=points[s],p2=points[s+1],p3=points[Math.min(points.length-1,s+2)];
    for(let n=s?1:0;n<=steps;n++){
      const t=n/steps;
      path.push({p:p1.map((v,k)=>0.5*(2*v+(p2[k]-p0[k])*t+(2*p0[k]-5*v+4*p2[k]-p3[k])*t*t+(3*v-p0[k]-3*p2[k]+p3[k])*t*t*t)),r:radii[s]+(radii[s+1]-radii[s])*t});
    }
  }
  return path;
}
// A continuous tapered tube: rings share vertices and the frame is carried along,
// so there are no steps between segments. Bark repeats every BARK_METRES.
function tube(path,sides,ground){
  const around=Math.max(1,Math.round(2*Math.PI*path[0].r/BARK_METRES));
  let side=null,length=0,previous=null;
  for(let i=0;i<path.length;i++){
    const {p,r}=path[i];
    const next=path[Math.min(path.length-1,i+1)].p, last=path[Math.max(0,i-1)].p;
    const axis=norm(next.map((v,k)=>v-last[k]));
    if(!side) side=norm(cross(axis,Math.abs(axis[1])<0.9?[0,1,0]:[1,0,0]));
    else {const d=side.reduce((s,v,k)=>s+v*axis[k],0); side=norm(side.map((v,k)=>v-axis[k]*d));}
    const up=norm(cross(axis,side));
    if(i) length+=Math.hypot(...p.map((v,k)=>v-path[i-1].p[k]));
    // Darker, mossier foot; smoother and paler higher up.
    const height=ground===undefined?1:Math.min(1,Math.max(0,(p[1]-ground)/1.8));
    const shade=0.72+0.28*height;
    const ring=[];
    for(let k=0;k<=sides;k++){
      const angle=k/sides*Math.PI*2, n=add(mul(side,Math.cos(angle)),mul(up,Math.sin(angle)));
      const knot=k===sides?0:0.05*Math.sin(angle*3+length*5.0)+0.03*Math.sin(angle*7-length*11.0);
      const grain=shade*(0.95+0.1*((Math.sin(k%sides*12.9+i*78.2)*43758.5)%1+1)%1*1);
      ring.push(vertex(add(p,mul(n,r*(1+knot))),n,[k/sides*around,length/BARK_METRES],[grain,grain*0.98,grain*0.95],1));
    }
    // Counter-clockwise seen from outside, so the lit side faces the viewer.
    if(previous) for(let k=0;k<sides;k++){triangle(previous[k],ring[k+1],ring[k]);triangle(previous[k],previous[k+1],ring[k+1]);}
    previous=ring;
  }
}
function card(p,size,centre,layer,shade){
  const angle=random()*Math.PI*2, tilt=(random()-0.5)*1.3;
  const right=[Math.cos(angle),0,Math.sin(angle)], up=norm([-Math.sin(angle)*Math.sin(tilt),Math.cos(tilt),Math.cos(angle)*Math.sin(tilt)]);
  const outward=norm([p[0]-centre[0],(p[1]-centre[1])*0.8+0.5,p[2]-centre[2]]);
  const tint=[shade*(0.94+random()*0.10),shade*(0.97+random()*0.08),shade*(0.90+random()*0.10)];
  const ids=[];
  for(const [x,y,u,v] of [[-1,-1,0.001,0.999],[1,-1,0.999,0.999],[1,1,0.999,0.001],[-1,1,0.001,0.001]])
    ids.push(vertex(add(p,add(mul(right,x*size/2),mul(up,y*size/2))),outward,[u,v],tint,layer));
  triangle(ids[0],ids[1],ids[2]);triangle(ids[0],ids[2],ids[3]);
}
const inventory=JSON.parse(fs.readFileSync(path.join(root,'tools/tree-inventory.json'),'utf8')).trees;
function direction(){
  const y=random()*1.7-0.7, a=random()*Math.PI*2, flat=Math.sqrt(1-Math.min(1,y*y));
  return [Math.cos(a)*flat,Math.min(1,y),Math.sin(a)*flat];
}
const counts={};
for(const tree of roots){
  if(!tree.leaf.length) throw new Error(`No foliage near ${tree.x}, ${tree.z}`);
  const known=inventory.find(t=>Math.hypot(t.x-tree.x,t.z-tree.z)<1.5);
  // Trunks missing from the inventory follow the dominant species of the street.
  const species=known?.species??'celtis_australis';
  counts[species]=(counts[species]??0)+1;
  const catalpa=species==='catalpa_bignonioides';
  const ys=tree.leaf.map(p=>p[1]).sort((a,b)=>a-b);
  const top=ys[Math.floor((ys.length-1)*0.98)], height=Math.max(3.5,top-tree.y);
  // Hackberry: smooth clear bole, ascending limbs, broad dense dome.
  // Catalpa: short bole and a low rounded head of very large leaves.
  const radius=Math.min(catalpa?2.7:3.6,Math.max(1.4,(known?.crown??6)*0.45));
  const forkY=tree.y+Math.min(catalpa?2.5:3.0,height*(catalpa?0.38:0.34));
  const crownHeight=Math.max(2.4,tree.y+height-forkY);
  const centre=[tree.x,forkY+crownHeight*0.56,tree.z];
  const baseRadius=Math.min(0.23,Math.max(0.12,height*0.022));
  const lean=()=>(random()-0.5)*0.22;
  const at=(y,x=0,z=0)=>[tree.x+x,y,tree.z+z];
  // One leader from the root flare to the upper crown, thinning as limbs leave it.
  const bend=[lean(),lean()];
  const leader=spline([
    at(tree.y-0.05),at(tree.y+0.18),at(tree.y+0.55),
    at(tree.y+(forkY-tree.y)*0.62,bend[0]*0.5,bend[1]*0.5),
    at(forkY,bend[0],bend[1]),
    at(forkY+crownHeight*0.36,bend[0]+lean(),bend[1]+lean()),
    at(forkY+crownHeight*0.74,bend[0]+lean()*2,bend[1]+lean()*2),
  ],[baseRadius*1.55,baseRadius*1.16,baseRadius,baseRadius*0.93,baseRadius*0.84,baseRadius*0.45,baseRadius*0.1],6);
  tube(leader,16,tree.y);
  const joints=leader.filter(j=>j.p[1]>forkY+0.3);
  const limbs=catalpa?4:5;
  const turn=random()*Math.PI*2;
  for(let b=0;b<limbs;b++){
    const angle=turn+b*2.4+random()*0.3, spread=radius*(0.48+random()*0.24);
    // Limbs leave the leader at staggered heights and sweep up and outwards.
    const rise=forkY-0.45+b*(crownHeight*0.3/limbs);
    const base=leader.reduce((best,j)=>Math.abs(j.p[1]-rise)<Math.abs(best.p[1]-rise)?j:best);
    const out=(d,y)=>[base.p[0]+Math.cos(angle)*d,base.p[1]+y,base.p[2]+Math.sin(angle)*d];
    const limb=spline([
      out(0,-0.45),out(0.05,0),out(spread*0.34,crownHeight*0.22),out(spread*0.68,crownHeight*(0.36+random()*0.08)),out(spread,crownHeight*(0.5+random()*0.14)),
    ],[base.r*0.4,base.r*0.7,base.r*0.48,base.r*0.32,base.r*0.14],6);
    tube(limb,10);
    joints.push(...limb.slice(11));
  }
  const clumps=[];
  for(let c=0;c<(catalpa?34:64);c++){
    const d=direction(), reach=c%4===0?0.45:0.72+random()*0.3;
    const clump=[centre[0]+d[0]*radius*reach,centre[1]+d[1]*crownHeight*0.48*reach,centre[2]+d[2]*radius*reach];
    const distance=j=>Math.hypot(...j.p.map((v,k)=>v-clump[k]));
    const from=joints.reduce((best,j)=>distance(j)<distance(best)?j:best);
    const middle=from.p.map((v,k)=>(v+clump[k])/2+(k===1?0.22:lean()));
    const r=Math.min(from.r*0.65,baseRadius*0.17);
    tube(spline([from.p,middle,clump],[r,r*0.55,baseRadius*0.025],2),3);
    clumps.push(clump);
  }
  const cards=catalpa?800:2300, spread=catalpa?0.55:0.5;
  for(let n=0;n<cards;n++){
    const clump=clumps[n%clumps.length], d=direction(), r=Math.cbrt(random())*spread;
    const p=add(clump,[d[0]*r,d[1]*r*0.7,d[2]*r]);
    const depth=Math.hypot((p[0]-centre[0])/radius,(p[1]-centre[1])/(crownHeight*0.5),(p[2]-centre[2])/radius);
    card(p,catalpa?0.6+random()*0.25:0.4+random()*0.2,centre,catalpa?7:6,0.55+0.4*Math.min(1,depth)+random()*0.08);
  }
}
const retained=[];
for(let i=0;i<indices.length;i+=3){
  const layers=[0,1,2].map(j=>Math.round(vertices[indices[i+j]*12+11]));
  const tree=layers.map(l=>treeLayers.has(l));
  if(tree.some(Boolean)&&!tree.every(Boolean)) throw new Error(`Mixed tree triangle at ${i/3}`);
  if(!tree[0]) retained.push(indices[i],indices[i+1],indices[i+2]);
}
const all=[...retained,...newIndices];
const remap=new Int32Array(floatCount/12+extra.length/12).fill(-1);
const packed=[];
for(let k=0;k<all.length;k++){
  const old=all[k];
  if(remap[old]<0){
    remap[old]=packed.length/12;
    const base=old*12;
    for(let c=0;c<12;c++) packed.push(base<floatCount?vertices[base+c]:extra[base-floatCount+c]);
  }
  all[k]=remap[old];
}
const totalVertices=packed.length/12;
if(totalVertices>600000) throw new Error(`Vertex budget exceeded: ${totalVertices}`);
const output=Buffer.alloc(8+packed.length*4+all.length*4);
input.copy(output,0,0,8); output.writeUInt32LE(packed.length,0);
new Float32Array(output.buffer,output.byteOffset+8,packed.length).set(packed);
new Uint32Array(output.buffer,output.byteOffset+8+packed.length*4,all.length).set(all);
fs.writeFileSync(path.join(models,'decor.bin'),output);

const imagePath = name => path.join(source,name);
const size=(await sharp(imagePath('LeafSet024/LeafSet024_1K-JPG_Color.jpg')).metadata()).width;
const tile=Math.floor(size/3);
// One leaf from the 3x3 scan, reshaped, tinted and rotated.
async function singleLeaf(index,width,height,angle,brightness){
  const area={left:(index%3)*tile,top:Math.floor(index/3%3)*tile,width:tile,height:tile};
  const colour=await sharp(imagePath('LeafSet024/LeafSet024_1K-JPG_Color.jpg')).extract(area).resize(width,height,{fit:'fill'}).removeAlpha().modulate({brightness,saturation:0.9}).raw().toBuffer();
  const alpha=await sharp(imagePath('LeafSet024/LeafSet024_1K-JPG_Opacity.jpg')).extract(area).resize(width,height,{fit:'fill'}).greyscale().raw().toBuffer();
  const rgba=Buffer.alloc(width*height*4);
  for(let k=0;k<width*height;k++){colour.copy(rgba,k*4,k*3,k*3+3);rgba[k*4+3]=alpha[k*alpha.length/(width*height)];}
  return sharp(rgba,{raw:{width,height,channels:4}}).rotate(angle,{background:{r:0,g:0,b:0,alpha:0}}).png().toBuffer();
}
// A sprig: a few twigs from the base of the card with leaves along them.
async function sprig({leaves,width,height,brightness}){
  const layers=[], stems=[];
  for(let n=0;n<leaves;n++){
    const twig=n%3, along=(Math.floor(n/3)+1)/Math.ceil(leaves/3);
    const endX=256+(twig-1)*150, endY=90+Math.abs(twig-1)*90;
    const x=256+(endX-256)*along, y=500+(endY-500)*along, side=n%2?1:-1;
    const angle=side*(35+random()*55)+(twig-1)*25;
    const image=await singleLeaf(Math.floor(random()*9),width,height,angle,brightness*(0.9+random()*0.2));
    const meta=await sharp(image).metadata();
    const radians=angle*Math.PI/180;
    const left=Math.round(Math.min(512-meta.width,Math.max(0,x+Math.sin(radians)*height*0.45-meta.width/2)));
    const upper=Math.round(Math.min(512-meta.height,Math.max(0,y-Math.cos(radians)*height*0.45-meta.height/2)));
    layers.push({input:image,left,top:upper});
  }
  for(let twig=0;twig<3;twig++) stems.push(`<path d="M256 508 Q256 330 ${256+(twig-1)*150} ${90+Math.abs(twig-1)*90}" stroke="#5a5238" stroke-width="5" fill="none"/>`);
  const svg=Buffer.from(`<svg width="512" height="512">${stems.join('')}</svg>`);
  return sharp({create:{width:512,height:512,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite([{input:svg,left:0,top:0},...layers]).raw().toBuffer();
}
// RGB dilation retains foliage colour beneath transparent pixels, preventing dark filtered edges.
function dilate(image){
  let mask=new Uint8Array(512*512);for(let k=0;k<mask.length;k++)mask[k]=image[k*4+3]>64?1:0;
  for(let pass=0;pass<12;pass++){
    const next=mask.slice();
    for(let y=1;y<511;y++)for(let x=1;x<511;x++){
      const k=y*512+x;if(mask[k])continue;
      for(const n of [k-1,k+1,k-512,k+512])if(mask[n]){for(let c=0;c<3;c++)image[k*4+c]=image[n*4+c];next[k]=1;break;}
    } mask=next;
  }
  return image;
}
// Celtis australis: small narrow serrate leaves. Catalpa: a few very large pale ones.
const hackberry=dilate(await sprig({leaves:24,width:58,height:112,brightness:0.82}));
const catalpaLeaves=dilate(await sprig({leaves:7,width:176,height:196,brightness:1.12}));
const bark=await sharp(imagePath('Bark007/Bark007_1K-JPG_Color.jpg')).resize(512,512).modulate({saturation:0.45,brightness:0.95}).linear([1.05,1.0,0.92],[0,0,0]).ensureAlpha().raw().toBuffer();
const atlas=await sharp(path.join(models,'decor.orig.webp')).ensureAlpha().raw().toBuffer();
for(const [layer,cell] of [[1,bark],[6,hackberry],[7,catalpaLeaves]]){
  const ox=(layer%8)*512,oy=Math.floor(layer/8)*512;
  for(let y=0;y<512;y++)cell.copy(atlas,((oy+y)*4096+ox)*4,y*512*4,(y+1)*512*4);
}
await sharp(atlas,{raw:{width:4096,height:4096,channels:4}}).webp({lossless:true,exact:true,effort:4}).toFile(path.join(models,'decor.webp'));
await sharp({create:{width:1536,height:512,channels:4,background:'#444'}}).composite([
  {input:bark,raw:{width:512,height:512,channels:4},left:0,top:0},
  {input:hackberry,raw:{width:512,height:512,channels:4},left:512,top:0},
  {input:catalpaLeaves,raw:{width:512,height:512,channels:4},left:1024,top:0},
]).png().toFile(path.join(models,'tree-atlas-preview.png'));
console.log(counts, `vertices: ${totalVertices}; triangles: ${all.length/3}`);
