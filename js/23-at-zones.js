/* ARCHITREND classified 3DS faces → attic, crawlspace and sloped-ceiling zones for EP.
   Rooms stay floor-outline prisms; roof faces only decide the heights above them. */
(function(){
  'use strict';
  const Z_TOL=0.03, LEVEL_TOL=0.05;
  const round=v=>Math.round(v*1e6)/1e6;

  function faceNormal(f){
    const vs=f.verts||[], tris=f.tris&&f.tris.length?f.tris:vs.slice(2).map((_,i)=>[0,i+1,i+2]);
    let x=0,y=0,z=0;
    tris.forEach(t=>{
      const a=vs[t[0]],b=vs[t[1]],c=vs[t[2]];if(!a||!b||!c)return;
      const u=[b.x-a.x,b.y-a.y,b.z-a.z],v=[c.x-a.x,c.y-a.y,c.z-a.z];
      x+=u[1]*v[2]-u[2]*v[1];y+=u[2]*v[0]-u[0]*v[2];z+=u[0]*v[1]-u[1]*v[0];
    });
    const len=Math.hypot(x,y,z);
    return len>1e-12?{x:x/len,y:y/len,z:z/len}:null;
  }
  function isFlat(f){const n=faceNormal(f);return !!n&&Math.abs(n.z)>0.98;}
  // Sloped roof/attic faces grouped into planes; heights are read from the plane, coverage from the faces.
  function roofPlanes(faces){
    const planes=[];
    (faces||[]).forEach(f=>{
      if(f.sslKey!=='roof'&&f.sslKey!=='attic')return;
      let n=faceNormal(f);if(!n||Math.abs(n.z)<0.15||Math.abs(n.z)>0.98)return;
      if(n.z<0)n={x:-n.x,y:-n.y,z:-n.z};
      const p=f.verts[0],d=n.x*p.x+n.y*p.y+n.z*p.z;
      let g=planes.find(q=>q.n.x*n.x+q.n.y*n.y+q.n.z*n.z>Math.cos(3*Math.PI/180)&&Math.abs(q.d-d)<Z_TOL);
      if(!g){g={n,d,faces:[]};planes.push(g);}
      g.faces.push(f);
    });
    return planes;
  }
  const heightOf=(p,x,y)=>(p.d-p.n.x*x-p.n.y*y)/p.n.z;
  function segDist(x,y,a,b){
    const dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy,t=l?Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/l)):0;
    return Math.hypot(x-a.x-t*dx,y-a.y-t*dy);
  }
  function covers(plane,x,y){
    return plane.faces.some(f=>{
      if(atPointInFaceXY(x,y,f))return true;
      const vs=f.verts;
      return (f.tris||[]).some(t=>[[0,1],[1,2],[2,0]].some(([i,j])=>segDist(x,y,vs[t[i]],vs[t[j]])<Z_TOL));
    });
  }
  function coveringHeight(planes,x,y){
    const zs=planes.filter(p=>covers(p,x,y)).map(p=>heightOf(p,x,y));
    return zs.length?Math.min(...zs):null;
  }
  // Cell centres of the ring's own coordinate grid: every rectilinear sub-area gets a probe.
  function probes(ring,planes){
    const extra=(planes||[]).flatMap(p=>p.faces.flatMap(f=>f.verts));
    const xs=atUniq(ring.map(p=>p.x).concat(extra.map(v=>v.x)),0.004),ys=atUniq(ring.map(p=>p.y).concat(extra.map(v=>v.y)),0.004),out=[];
    for(let i=0;i+1<xs.length;i++)for(let j=0;j+1<ys.length;j++){
      const x=(xs[i]+xs[i+1])/2,y=(ys[j]+ys[j+1])/2;
      if(atPointInRing(x,y,ring))out.push({x,y});
    }
    return out;
  }
  function clipHalf(poly,a,b,c){
    const out=[],f=p=>a*p.x+b*p.y+c;
    poly.forEach((p,i)=>{
      const q=poly[(i+1)%poly.length],fp=f(p),fq=f(q);
      if(fp<=1e-9)out.push(p);
      if((fp<-1e-9&&fq>1e-9)||(fp>1e-9&&fq<-1e-9)){const t=fp/(fp-fq);out.push({x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)});}
    });
    return out;
  }
  function ringArea(r){let a=0;r.forEach((p,i)=>{const q=r[(i+1)%r.length];a+=p.x*q.y-q.x*p.y;});return a/2;}
  function clean3(vs){
    const out=[];
    vs.map(p=>p.map(round)).forEach(p=>{const q=out[out.length-1];if(!q||Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2])>1e-6)out.push(p);});
    while(out.length>1&&Math.hypot(...out[0].map((x,i)=>x-out[out.length-1][i]))<=1e-6)out.pop();
    for(let i=0;i<out.length&&out.length>3;){
      const a=out[(i-1+out.length)%out.length],b=out[i],c=out[(i+1)%out.length];
      const u=b.map((x,k)=>x-a[k]),v=c.map((x,k)=>x-b[k]);
      const cr=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);
      if(cr<1e-9){out.splice(i,1);i=0;}else i++;
    }
    return out;
  }
  // Closed solid over a CCW ring: flat bottom at z0, top on the lowest covering roof plane.
  function cappedSolid(ring,z0,planes,label){
    const pts=probes(ring,planes);
    const relevant=planes.filter(p=>pts.some(q=>covers(p,q.x,q.y)));
    if(!relevant.length)throw new Error(label+'の上に屋根面がありません。');
    const lowest=(x,y)=>Math.min(...relevant.map(p=>heightOf(p,x,y)));
    for(const q of pts){
      const cov=coveringHeight(relevant,q.x,q.y);
      if(cov==null)throw new Error(label+'の一部を屋根面が覆っていません（'+q.x.toFixed(2)+', '+q.y.toFixed(2)+'）。');
      if(Math.abs(cov-lowest(q.x,q.y))>Z_TOL)throw new Error(label+'の屋根に谷・段差があります。今の処理は、屋根面の低い方を上面とみなせる形（切妻・寄棟・片流れ）だけに対応します。');
      if(lowest(q.x,q.y)<=z0+0.01)throw new Error(label+'で屋根面が下端より低くなっています。');
    }
    const roofs=[];
    relevant.forEach(p=>{
      let poly=ring.slice();
      relevant.forEach(o=>{
        if(o===p||!poly.length)return;
        poly=clipHalf(poly,-p.n.x/p.n.z+o.n.x/o.n.z,-p.n.y/p.n.z+o.n.y/o.n.z,p.d/p.n.z-o.d/o.n.z);
      });
      if(poly.length>=3&&Math.abs(ringArea(poly))>1e-4)roofs.push({plane:p,xy:poly,vertices:clean3(poly.map(q=>[q.x,q.y,heightOf(p,q.x,q.y)]))});
    });
    const breaks=roofs.flatMap(r=>r.xy);
    const walls=ring.map((a,i)=>{
      const b=ring[(i+1)%ring.length],dx=b.x-a.x,dy=b.y-a.y,l=dx*dx+dy*dy;
      const ts=[0,1];
      breaks.forEach(p=>{const t=((p.x-a.x)*dx+(p.y-a.y)*dy)/l;if(t>1e-9&&t<1-1e-9&&segDist(p.x,p.y,a,b)<1e-6)ts.push(t);});
      const top=[...new Set(ts.map(t=>round(t)))].sort((s,t)=>t-s).map(t=>{const x=a.x+t*dx,y=a.y+t*dy;return [x,y,lowest(x,y)];});
      return clean3([[a.x,a.y,z0],[b.x,b.y,z0],...top]);
    }).filter(w=>w.length>=3);
    return {floor:ring.slice().reverse().map(p=>[round(p.x),round(p.y),round(z0)]),roofs:roofs.filter(r=>r.vertices.length>=3).map(r=>r.vertices),walls};
  }
  function prismSolid(ring,z0,z1){
    return {floor:ring.slice().reverse().map(p=>[round(p.x),round(p.y),round(z0)]),roofs:[ring.map(p=>[round(p.x),round(p.y),round(z1)])],
      walls:ring.map((a,i)=>{const b=ring[(i+1)%ring.length];return [[a.x,a.y,z0],[b.x,b.y,z0],[b.x,b.y,z1],[a.x,a.y,z1]].map(p=>p.map(round));})};
  }
  function unionRings(rings,label){
    const xs=atUniq(rings.flatMap(r=>r.map(p=>p.x)),0.004),ys=atUniq(rings.flatMap(r=>r.map(p=>p.y)),0.004);
    const inside=(i,j)=>{const x=(xs[i]+xs[i+1])/2,y=(ys[j]+ys[j+1])/2;return rings.some(r=>atPointInRing(x,y,r));};
    const out=epGridOutlines(xs,ys,xs.length-1,ys.length-1,inside)||[];
    out.forEach((r,i)=>out.forEach((o,j)=>{if(i!==j&&atPointInRing(o[0].x,o[0].y,r))throw new Error(label+'の外形に穴（中庭・吹抜けの抜け等）があります。今の処理は穴のない外形だけに対応します。');}));
    return out;
  }
  function ccw(ring){const r=ring.map(p=>({x:p.x,y:p.y}));return ringArea(r)<0?r.reverse():r;}
  function addSolid(m,rid,solid,roles){
    if(solid.floor)m.surfaces.push({id:rid+'_F',roomId:rid,type:'Floor',boundary:roles.floorBoundary||'Outdoors',zoneRole:roles.floor,vertices:solid.floor});
    solid.roofs.forEach((v,i)=>m.surfaces.push({id:rid+'_R'+(solid.roofs.length>1?i:''),roomId:rid,type:roles.topType||'Roof',boundary:'Outdoors',zoneRole:roles.top,vertices:v}));
    solid.walls.forEach((v,i)=>m.surfaces.push({id:rid+'_W'+i,roomId:rid,type:'Wall',boundary:'Outdoors',zoneRole:roles.wall,vertices:v}));
  }

  // Replaces the flat tops of rooms under a sloped roof and adds void / attic / crawlspace zones.
  function build(m,faces,rooms){
    const report={attics:[],crawlspaces:[],sloped:[],voids:[],notes:[]};
    const planes=roofPlanes(faces);
    const ceilings=(faces||[]).filter(f=>isFlat(f)&&(['天井','内床','2F床'].includes(f.nameJa)||f.sslKey==='attic'));
    const byKey=new Map(m.rooms.map(r=>[r.sourceId,r]));
    // Shared room tops are per story. Areas with no floor above (stairwell, double height) up to the
    // next covering ceiling become void zones joined to the room below by an air boundary.
    const cells=rooms.filter(r=>byKey.has(r.key)).map(r=>({room:byKey.get(r.key),ring:ccw(r.ring),z:r.z,zTop:r.zTop}));
    atUniq(cells.map(c=>c.zTop),LEVEL_TOL).forEach(level=>{
      const lower=cells.filter(c=>Math.abs(c.zTop-level)<LEVEL_TOL),upper=cells.filter(c=>Math.abs(c.z-level)<LEVEL_TOL);
      const xs=atUniq(lower.concat(upper).flatMap(c=>c.ring.map(p=>p.x)),0.004),ys=atUniq(lower.concat(upper).flatMap(c=>c.ring.map(p=>p.y)),0.004);
      const top=new Map();
      for(let i=0;i+1<xs.length;i++)for(let j=0;j+1<ys.length;j++){
        const x=(xs[i]+xs[i+1])/2,y=(ys[j]+ys[j+1])/2;
        if(!lower.some(c=>atPointInRing(x,y,c.ring))||upper.some(c=>atPointInRing(x,y,c.ring)))continue;
        const zs=ceilings.filter(f=>atFaceZ(f)>level+LEVEL_TOL&&atPointInFaceXY(x,y,f)).map(atFaceZ);
        if(zs.length)top.set(i+','+j,Math.round(Math.min(...zs)/LEVEL_TOL)*LEVEL_TOL);
      }
      [...new Set(top.values())].forEach(zc=>{
        const z1=Math.min(...ceilings.map(atFaceZ).filter(z=>Math.abs(z-zc)<LEVEL_TOL));
        epGridOutlines(xs,ys,xs.length-1,ys.length-1,(i,j)=>top.get(i+','+j)===zc).forEach(ring=>{
          const n=report.voids.length+1,rid='AT_VOID'+n,name='吹抜'+n;
          m.rooms.push({id:rid,name,zoneKind:'void',conditioned:false,people:0,equipmentW:0,ventilationACH:0});
          addSolid(m,rid,prismSolid(ring,level,z1),{floor:'void-floor',top:'void-top',wall:'void-wall'});
          cells.push({room:m.rooms[m.rooms.length-1],ring:ccw(ring),z:level,zTop:z1});
          report.voids.push(rid);
        });
      });
    });
    const tops=[];
    if(planes.length)cells.forEach(c=>{
      const pts=probes(c.ring);if(!pts.length)return;
      const above=cells.some(o=>o!==c&&Math.abs(o.z-c.zTop)<LEVEL_TOL&&pts.some(q=>atPointInRing(q.x,q.y,o.ring)));
      if(above||!pts.some(q=>coveringHeight(planes,q.x,q.y)!=null))return;
      const ceiling=ceilings.some(f=>Math.abs(atFaceZ(f)-c.zTop)<LEVEL_TOL&&pts.some(q=>atPointInFaceXY(q.x,q.y,f)));
      tops.push(Object.assign({ceiling},c));
    });
    tops.filter(t=>!t.ceiling).forEach(t=>{
      const solid=cappedSolid(t.ring,t.z,planes,t.room.name||t.room.id),kind=t.room.zoneKind;
      const keep=m.surfaces.filter(s=>s.roomId===t.room.id&&s.zoneRole==='void-floor');
      m.surfaces=m.surfaces.filter(s=>s.roomId!==t.room.id);
      addSolid(m,t.room.id,kind==='void'?Object.assign(solid,{floor:null}):solid,kind==='void'?{top:'void-top',wall:'void-wall'}:{});
      m.surfaces.push(...keep);
      if(kind!=='void')t.room.zoneKind='sloped';
      report.sloped.push(t.room.id);
    });
    atUniq(tops.filter(t=>t.ceiling).map(t=>t.zTop),LEVEL_TOL).forEach(z=>{
      const group=tops.filter(t=>t.ceiling&&Math.abs(t.zTop-z)<LEVEL_TOL);
      unionRings(group.map(t=>t.ring),'小屋裏').forEach(ring=>{
        const n=report.attics.length+1,rid='AT_ATTIC'+n,name='小屋裏'+(n>1?n:'');
        const solid=cappedSolid(ring,z,planes,name);
        m.rooms.push({id:rid,name,zoneKind:'attic',conditioned:false,people:0,equipmentW:0,ventilationACH:0});
        addSolid(m,rid,solid,{floor:'attic-floor',top:'attic-roof',wall:'attic-wall'});
        report.attics.push(rid);
      });
    });
    const found=(faces||[]).filter(f=>f.sslKey==='found');
    if(found.length&&cells.length){
      const zBase=Math.min(...found.flatMap(f=>f.verts.map(v=>v.z))),zLow=Math.min(...cells.map(c=>c.z));
      if(zLow-zBase>0.1){
        unionRings(cells.filter(c=>Math.abs(c.z-zLow)<LEVEL_TOL).map(c=>c.ring),'床下').forEach(ring=>{
          const n=report.crawlspaces.length+1,rid='AT_CRAWL'+n,name='床下'+(n>1?n:'');
          m.rooms.push({id:rid,name,zoneKind:'crawlspace',conditioned:false,people:0,equipmentW:0,ventilationACH:0});
          addSolid(m,rid,prismSolid(ring,zBase,zLow),{floor:'crawl-slab',floorBoundary:'Ground',top:'crawl-ceiling',topType:'Ceiling',wall:'crawl-wall'});
          report.crawlspaces.push(rid);
        });
      }else report.notes.push('基礎の下端と1F床の差が10cm以下のため、床下ゾーンは作りませんでした。');
    }
    m.envelopeZones=report;
    return report;
  }

  const layer=(name,thickness,conductivity,density,specificHeat)=>({name,thickness,conductivity,density,specificHeat});
  const CONCRETE=t=>layer('コンクリート',t,1.6,2300,880), PLYWOOD=t=>layer('合板',t,.14,600,1600), GYPSUM=t=>layer('石膏ボード',t,.22,800,1090);
  // Assumed layers for parts ARCHITREND does not describe. Labels say so; values are editable in 03.
  function ensure(m,key,c){if(!m.constructions[key])m.constructions[key]=Object.assign({cfdMaterial:'2杉(1)',cfdThickness:.03},c);return key;}
  function mirrored(m,key,c){ensure(m,key,c);ensure(m,key+'_rev',Object.assign({},c,{label:c.label+'（反対側）',layers:c.layers.slice().reverse()}));return [key,key+'_rev'];}
  function pdfLayers(data,part){
    const list=Object.values(data?.assemblies||{}).filter(a=>a.part===part);
    if(list.length!==1||list[0].ratio?.bridge>0)return null;
    return list[0].layers.slice().reverse().map(l=>layer(l.name.normalize('NFKC'),l.thicknessMm/1000,l.conductivity,30,1300));
  }
  function foundationLayers(data){
    const ins=(data?.foundation?.insulation||[]).filter(i=>i.material&&i.conductivity>0&&i.thicknessMm>0);
    const at=code=>ins.filter(i=>i.code===code).map(i=>Object.assign(layer(i.material.normalize('NFKC'),i.thicknessMm/1000,i.conductivity,30,1300),{architrendAssumed:'密度・比熱を仮定'}));
    const outside=at('R1'),inside=at('R4');
    return outside.length||inside.length?[...outside,CONCRETE(.15),...inside]:null;
  }
  // Assigns constructions and ventilation of attic / crawlspace parts for the chosen insulation line.
  function applyModes(m,data){
    const report=m.envelopeZones;if(!report)return;
    const s=m.settings=m.settings||{};
    s.roofInsulation=s.roofInsulation||(pdfLayers(data,'天井')?'ceiling':pdfLayers(data,'屋根')?'roof':'ceiling');
    s.floorInsulation=s.floorInsulation||(foundationLayers(data)?'foundation':'floor');
    const byId=new Map(m.surfaces.map(x=>[x.id,x])),rooms=new Map(m.rooms.map(r=>[r.id,r]));
    const applied=m.architrendImport?.applied||{};
    const imported=(x,key)=>{x.modeConstruction=false;x.construction=applied[x.id+'.construction']?.value||key;};
    const managed=(x,key)=>{x.modeConstruction=true;x.construction=key;};
    const roofMode=s.roofInsulation==='roof',foundationMode=s.floorInsulation==='foundation';
    const board=ensure(m,'AT_ceiling_board',{label:'仮定：天井（石膏ボード9.5mm）',layers:[GYPSUM(.0095)]});
    const ceilingIns=mirrored(m,'AT_ceiling_insulated',{label:pdfLayers(data,'天井')?'天井（外皮仕様表の断熱層＋石膏ボード仮定）':'仮定：天井断熱（断熱材200mm＋石膏ボード）',layers:[...(pdfLayers(data,'天井')||[layer('断熱材',.2,.04,24,840)]),GYPSUM(.0095)]});
    const sheathing=ensure(m,'AT_roof_sheathing',{label:'仮定：断熱なしの屋根（野地合板12mm）',layers:[PLYWOOD(.012)]});
    const gable=ensure(m,'AT_attic_wall',{label:'仮定：断熱なしの小屋裏外壁（合板12mm）',layers:[PLYWOOD(.012)]});
    const floorBoard=ensure(m,'AT_floor_board',{label:'仮定：床（合板24mm）',layers:[PLYWOOD(.024)]});
    const floorIns=mirrored(m,'AT_floor_insulated',{label:'仮定：床断熱（断熱材100mm＋合板24mm）',layers:[layer('断熱材',.1,.04,24,840),PLYWOOD(.024)]});
    const slab=ensure(m,'AT_slab',{label:'仮定：土間（コンクリート150mm、底盤の断熱は含まない）',layers:[CONCRETE(.15)]});
    const air=ensure(m,'AT_air_boundary',{kind:'airboundary',label:'吹抜・階段の空気境界（仮定：混合0.5回/h）',airExchange:'SimpleMixing',mixingACH:.5});
    const fLayers=foundationLayers(data);
    const foundIns=ensure(m,'AT_foundation_insulated',{label:fLayers?'基礎（外皮仕様表のR1・R4＋コンクリート仮定）':'仮定：基礎断熱（押出法ポリスチレン50mm＋コンクリート150mm）',layers:fLayers||[layer('押出法ポリスチレンフォーム',.05,.028,30,1300),CONCRETE(.15)]});
    const foundPlain=ensure(m,'AT_foundation',{label:'仮定：断熱なしの基礎（コンクリート150mm）',layers:[CONCRETE(.15)]});
    m.surfaces.forEach(x=>{
      const other=x.boundary==='Surface'?byId.get(x.adjacentSurfaceId):null;
      if(other?.zoneRole==='attic-floor'){x.type='Ceiling';x.zoneRole='attic-below';}
      if(other?.zoneRole==='crawl-ceiling')x.zoneRole='crawl-above';
      if(other?.zoneRole==='void-floor')x.zoneRole='void-below';
      switch(x.zoneRole){
        case 'attic-roof':roofMode?imported(x,'roof'):managed(x,sheathing);break;
        case 'attic-wall':x.boundary==='Outdoors'?(roofMode?imported(x,'wall'):managed(x,gable)):managed(x,'partition');break;
        case 'attic-floor':managed(x,x.boundary!=='Surface'?board:roofMode?board:ceilingIns[1]);break;
        case 'attic-below':managed(x,roofMode?board:ceilingIns[0]);break;
        case 'void-floor':case 'void-below':managed(x,air);break;
        case 'void-top':x.boundary==='Outdoors'?imported(x,'roof'):managed(x,'partition');break;
        case 'void-wall':x.boundary==='Outdoors'?imported(x,'wall'):managed(x,'partition');break;
        case 'crawl-wall':managed(x,x.boundary==='Outdoors'?(foundationMode?foundIns:foundPlain):'partition');break;
        case 'crawl-slab':managed(x,slab);break;
        case 'crawl-ceiling':managed(x,foundationMode?floorBoard:floorIns[1]);break;
        case 'crawl-above':managed(x,foundationMode?floorBoard:floorIns[0]);break;
      }
    });
    report.attics.forEach(id=>{const r=rooms.get(id);if(r)r.ventilationACH=roofMode?0:5;});
    report.crawlspaces.forEach(id=>{const r=rooms.get(id);if(r)r.ventilationACH=foundationMode?0:5;});
    report.modeNotes=[
      roofMode?'屋根断熱：屋根・小屋裏の外壁に外皮の構成を使い、天井は石膏ボードだけにします。小屋裏は換気なしの非空調室です。':'天井断熱：天井に断熱材を入れ、小屋裏の屋根・外壁は断熱なしにします。小屋裏換気は5回/hを仮定しています。',
      ...(report.voids.length?['吹抜・階段上部は空調なしのゾーンにし、下の部屋とは空気境界（Construction:AirBoundary、混合0.5回/hを仮定）でつなぎます。']:[]),
      foundationMode?'基礎断熱：基礎の立上りに断熱材を入れ、床は合板だけにします。床下は換気なしの非空調室です。土間（底盤）の外周断熱はEPの地盤モデルで扱えないため含みません。':'床断熱：1F床に断熱材を入れ、基礎は断熱なしにします。床下換気は5回/hを仮定しています。'
    ];
  }
  window.boundaryAtZones={roofPlanes,coveringHeight,cappedSolid,build,applyModes};
})();
