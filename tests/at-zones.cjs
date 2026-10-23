const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx={console,window:{},document:{getElementById:()=>null,querySelectorAll:()=>[]}};vm.createContext(ctx);
for(const file of ['12-energyplus.js','16-at-3ds.js','17-at-rooms.js','23-pipeline-defaults.js','23-at-zones.js'])
  vm.runInContext(fs.readFileSync('js/'+file,'utf8').replace(/^const (\w+)\s*=/mg,'var $1 ='),ctx,{filename:file});
const Z=ctx.window.boundaryAtZones,clone=x=>JSON.parse(JSON.stringify(x));
const face=(sslKey,nameJa,pts)=>({sslKey,nameJa,verts:pts.map(([x,y,z])=>({x,y,z})),tris:pts.slice(2).map((_,i)=>[0,i+1,i+2])});
const rect=(x0,y0,x1,y1)=>[{x:x0,y:y0},{x:x1,y:y0},{x:x1,y:y1},{x:x0,y:y1}];
// Two-storey gable house 6 m × 3 m: 1F room + stair, 2F room over x 0–4 only, ceiling at 5.4 over all,
// ridge along x at y 1.5 (z 7.0), eaves at y 0 / 3 (z 5.8), foundation 0.05–0.5.
function house({ceiling=true,roof}={}){
  const faces=[
    face('roof','屋根',roof?.[0]||[[0,0,5.8],[6,0,5.8],[6,1.5,7],[0,1.5,7]]),
    face('roof','屋根',roof?.[1]||[[0,1.5,7],[6,1.5,7],[6,3,5.8],[0,3,5.8]]),
    face('found','基礎',[[0,0,.05],[6,0,.05],[6,0,.5],[0,0,.5]])
  ];
  if(ceiling)faces.push(face('innerwall','天井',[[0,0,5.4],[6,0,5.4],[6,3,5.4],[0,3,5.4]]));
  const rooms=[{key:'r1',ring:rect(0,0,4,3),z:.5,zTop:3},{key:'stair',ring:rect(4,0,6,3),z:.5,zTop:3},{key:'r2',ring:rect(0,0,4,3),z:3,zTop:ceiling?5.4:6.4}];
  const m={rooms:rooms.map((r,i)=>({id:'R'+i,sourceId:r.key,name:r.key})),surfaces:[],constructions:clone(ctx.window.boundaryPipelineDefaults.constructions),settings:{}};
  return {m,faces,rooms};
}
// Signed volume of a zone from its (convex, outward CCW) faces.
function volume(m,rid){
  return m.surfaces.filter(s=>s.roomId===rid).reduce((sum,s)=>{
    const v=s.vertices;let t=0;
    for(let i=1;i+1<v.length;i++){const a=v[0],b=v[i],c=v[i+1];t+=a[0]*(b[1]*c[2]-b[2]*c[1])-a[1]*(b[0]*c[2]-b[2]*c[0])+a[2]*(b[0]*c[1]-b[1]*c[0]);}
    return sum+t/6;
  },0);
}

const h=house();const report=Z.build(h.m,h.faces,h.rooms);
assert.deepEqual(clone({a:report.attics,c:report.crawlspaces,v:report.voids,s:report.sloped}),{a:['AT_ATTIC1'],c:['AT_CRAWL1'],v:['AT_VOID1'],s:[]});
assert.ok(Math.abs(volume(h.m,'AT_VOID1')-2*3*2.4)<1e-9,'Stair void above the 1F stair reaches the ceiling');
assert.ok(Math.abs(volume(h.m,'AT_ATTIC1')-6*(3*.4+3*1.2/2))<1e-9,'Attic spans the ceiling incl. the void, up to both roof planes');
assert.ok(Math.abs(volume(h.m,'AT_CRAWL1')-6*3*.45)<1e-9,'Crawlspace from foundation bottom to the 1F floor');
const roofs=h.m.surfaces.filter(s=>s.roomId==='AT_ATTIC1'&&s.zoneRole==='attic-roof');
assert.equal(roofs.length,2);assert.equal(Math.max(...roofs.flatMap(s=>s.vertices.map(p=>p[2]))),7);
const gable=h.m.surfaces.find(s=>s.roomId==='AT_ATTIC1'&&s.zoneRole==='attic-wall'&&s.vertices.every(p=>p[0]===0));
assert.equal(gable.vertices.length,5,'Gable end follows the ridge');
assert.equal(h.m.surfaces.find(s=>s.zoneRole==='crawl-slab').boundary,'Ground');
assert.equal(h.rooms[1].zTop,3,'The shared CFD room data is not changed');
console.log('PASS: stair void, attic over ceiling and void, gable profile, crawlspace volume, CFD room data untouched');

const sloped=house({ceiling:false});const sr=Z.build(sloped.m,sloped.faces,sloped.rooms);
assert.deepEqual(clone(sr.attics),[]);assert.deepEqual(clone(sr.sloped).sort(),['R1','R2']);
assert.ok(Math.abs(volume(sloped.m,'R2')-4*3*(5.8+.6-3))<1e-9,'Room without a ceiling reaches the roof');
assert.equal(sloped.m.rooms.find(r=>r.id==='R2').zoneKind,'sloped');
console.log('PASS: rooms without a ceiling follow the roof planes');

const valley=house({roof:[[[0,0,7],[6,0,7],[6,1.5,5.8],[0,1.5,5.8]],[[0,1.5,5.8],[6,1.5,5.8],[6,3,7],[0,3,7]]]});
assert.throws(()=>Z.build(valley.m,valley.faces,valley.rooms),/谷・段差/);
const gap=house({roof:[[[0,0,5.8],[6,0,5.8],[6,1.5,7],[0,1.5,7]],[[0,1.5,7],[3,1.5,7],[3,3,5.8],[0,3,5.8]]]});
assert.throws(()=>Z.build(gap.m,gap.faces,gap.rooms),/覆っていません/);
console.log('PASS: valley roofs and uncovered areas are reported instead of guessed');

function paired(mode){
  const x=house();Z.build(x.m,x.faces,x.rooms);
  // Stand-in for /api/pair: the 2F ceiling pairs with the attic floor, the 1F floor with the crawlspace top.
  const link=(a,b)=>{a.boundary=b.boundary='Surface';a.adjacentSurfaceId=b.id;b.adjacentSurfaceId=a.id;};
  x.m.surfaces.push({id:'R2_R',roomId:'R2',type:'Roof',boundary:'Outdoors',vertices:[]},{id:'R0_F',roomId:'R0',type:'Floor',boundary:'Outdoors',vertices:[]});
  link(x.m.surfaces.find(s=>s.id==='R2_R'),x.m.surfaces.find(s=>s.zoneRole==='attic-floor'));
  link(x.m.surfaces.find(s=>s.id==='R0_F'),x.m.surfaces.find(s=>s.zoneRole==='crawl-ceiling'));
  Object.assign(x.m.settings,mode);Z.applyModes(x.m,null);return x.m;
}
const roofMode=paired({roofInsulation:'roof',floorInsulation:'foundation'}),by=(m,pred)=>m.surfaces.find(pred);
assert.equal(by(roofMode,s=>s.zoneRole==='attic-roof').construction,'roof');assert.equal(by(roofMode,s=>s.zoneRole==='attic-roof').modeConstruction,false,'Insulated roof stays open to the ARCHITREND import');
assert.equal(by(roofMode,s=>s.id==='R2_R').type,'Ceiling');assert.equal(by(roofMode,s=>s.id==='R2_R').construction,'AT_ceiling_board');
assert.equal(by(roofMode,s=>s.zoneRole==='crawl-wall').construction,'AT_foundation_insulated');assert.equal(by(roofMode,s=>s.id==='R0_F').construction,'AT_floor_board');
assert.equal(roofMode.rooms.find(r=>r.id==='AT_ATTIC1').ventilationACH,0);
const ceilingMode=paired({roofInsulation:'ceiling',floorInsulation:'floor'});
assert.equal(by(ceilingMode,s=>s.zoneRole==='attic-roof').construction,'AT_roof_sheathing');assert.ok(by(ceilingMode,s=>s.zoneRole==='attic-roof').modeConstruction);
assert.equal(by(ceilingMode,s=>s.id==='R2_R').construction,'AT_ceiling_insulated');assert.equal(by(ceilingMode,s=>s.zoneRole==='attic-floor').construction,'AT_ceiling_insulated_rev');
assert.deepEqual(clone(ceilingMode.constructions.AT_ceiling_insulated_rev.layers),clone(ceilingMode.constructions.AT_ceiling_insulated.layers).reverse(),'Interzone sides mirror the layer order');
assert.equal(by(ceilingMode,s=>s.zoneRole==='crawl-wall').construction,'AT_foundation');assert.equal(by(ceilingMode,s=>s.id==='R0_F').construction,'AT_floor_insulated');
assert.equal(ceilingMode.rooms.find(r=>r.id==='AT_ATTIC1').ventilationACH,5);assert.equal(ceilingMode.rooms.find(r=>r.id==='AT_CRAWL1').ventilationACH,5);
assert.equal(ceilingMode.constructions.AT_air_boundary.kind,'airboundary');
const pdf={assemblies:{'天井(1)':{part:'天井',spec:'GW',layers:[{name:'高性能ｸﾞﾗｽｳｰﾙ16K',conductivity:.038,thicknessMm:210}],ratio:{ins:1,bridge:0}}},foundation:{insulation:[{code:'R1',material:'ｽﾀｲﾛ',conductivity:.028,thicknessMm:50},{code:'R4',material:null}]}};
const fromPdf=house();Z.build(fromPdf.m,fromPdf.faces,fromPdf.rooms);Z.applyModes(fromPdf.m,pdf);
assert.equal(fromPdf.m.settings.roofInsulation,'ceiling');assert.equal(fromPdf.m.settings.floorInsulation,'foundation','Defaults follow the PDF parts');
assert.deepEqual(clone(fromPdf.m.constructions.AT_foundation_insulated.layers.map(l=>[l.name,l.thickness])),[['スタイロ',.05],['コンクリート',.15]]);
assert.deepEqual(clone(fromPdf.m.constructions.AT_ceiling_insulated.layers.map(l=>l.name)),['高性能グラスウール16K','石膏ボード']);
console.log('PASS: roof/ceiling and foundation/floor modes, mirrored interzone constructions, ventilation, PDF-based defaults');
