// WebGL2 renderer. Four passes, only when something changed:
//   1. ids     every province triangle writes its province number
//   2. near    distance to the closest coast / country / sphere / province line, full size
//   3. far     the same over a wide range at quarter size, for soft edge tints
//   3b. ink    pen styles only: rivers, mountains, woods and dotted borders
//   4. compose looks up the owner of each pixel's province and paints the styled map
// Repainting territory only changes a small state texture, so it costs nothing per province.
import { view } from './view.js';
import { LAKE, CELLS, cellOf } from './mesh.js';
import { drawSheet, S0 } from './ink.js';

const PROJ = `
uniform int uProj; uniform vec2 uCg, uCf, uHalf, uCp; uniform vec2 uLat0; uniform float uK, uWrap, uSecT, uTanT;
const float RAD=0.017453292519943295;
vec3 proj(vec2 g){
  float dx=((g.x-uCg.x)-uCf.x)*1e-4+uWrap, dy=((g.y-uCg.y)-uCf.y)*1e-4;
  if(uProj==0){
    float lat=g.y*1e-4, y, d=dy*RAD;
    if(abs(d)<.02&&abs(lat)<85.) y=d*uSecT*(1.+d*.5*(uTanT+d*(uSecT*uSecT+uTanT*uTanT)/3.));
    else y=log(tan(.7853981633974483+clamp(lat,-85.05,85.05)*RAD*.5))-uCp.y;
    return vec3(dx*RAD*uK,y*uK,1.);
  }
  if(uProj==1){
    float t=asin(.8660254037844386*sin(g.y*1e-4*RAD)),t2=t*t,t6=t2*t2*t2;
    return vec3((g.x*1e-4*RAD*cos(t)/(.8660254037844386*(1.340264-.243318*t2+t6*(.006251+.034164*t2)))-uCp.x)*uK,(t*(1.340264-.081106*t2+t6*(.000893+.003796*t2))-uCp.y)*uK,1.);
  }
  float l=dx*RAD,a=g.y*1e-4*RAD,ca=cos(a),sa=sin(a),cl=cos(l);
  return vec3(ca*sin(l)*uK,(uLat0.y*sa-uLat0.x*ca*cl)*uK,uLat0.x*sa+uLat0.y*ca*cl);
}`;
const STATE = `
uniform highp usampler2D uProv; 
uvec4 st(uint id){return id>=65534u?uvec4(0u):texelFetch(uProv,ivec2(int(id&255u),int(id>>8u)),0);}`;

const VS_ID = `#version 300 es
precision highp float;precision highp int;
layout(location=0) in vec2 aPos;layout(location=1) in uint aId;${PROJ}
flat out uint vId;out float vZ;
void main(){vec3 p=proj(aPos);vId=aId;vZ=p.z;gl_Position=vec4(p.xy/uHalf,0.,1.);}`;
const FS_ID = `#version 300 es
precision highp float;precision highp int;flat in uint vId;in float vZ;out vec4 o;
void main(){if(vZ<0.)discard;o=vec4(float(vId&255u)/255.,float(vId>>8u)/255.,1.,1.);}`;

const VS_LN = `#version 300 es
precision highp float;precision highp int;
layout(location=0) in vec4 aSeg;layout(location=1) in uvec2 aLR;${PROJ}${STATE}
uniform float uR,uMode;out vec2 vP;flat out vec4 vAB;flat out vec4 vC;
void main(){
  vec2 q=vec2(float(gl_VertexID&1)*2.-1.,float(gl_VertexID>>1)*2.-1.);
  vec4 c=vec4(0.);uint L=aLR.x,R=aLR.y;
  if(R>=65534u||L>=65534u)c.b=1.;
  else{uvec4 a=st(L),b=st(R);
    if(a.r!=b.r)c.r=1.;
    if((a.g&255u)!=(b.g&255u)||(a.b&255u)!=(b.b&255u))c.g=1.;
    if(c.r+c.g==0.)c.a=1.;}
  if(uMode<.5&&c.r+c.b==0.)c.a=max(c.a,0.);
  vec3 A=proj(aSeg.xy),B=proj(aSeg.zw);
  if(min(A.z,B.z)<0.||(uMode>.5&&c.r+c.g+c.b==0.)){gl_Position=vec4(9.,9.,9.,1.);return;}
  vec2 d=B.xy-A.xy;float len=length(d);d=len>1e-4?d/len:vec2(1.,0.);vec2 n=vec2(-d.y,d.x);
  vec2 p=(q.x<0.?A.xy:B.xy)+d*q.x*uR+n*q.y*uR;
  vP=p;vAB=vec4(A.xy,B.xy);vC=c;gl_Position=vec4(p/uHalf,0.,1.);
}`;
const FS_LN = `#version 300 es
precision highp float;in vec2 vP;flat in vec4 vAB;flat in vec4 vC;uniform float uR;out vec4 o;
void main(){vec2 pa=vP-vAB.xy,ba=vAB.zw-vAB.xy;float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.);
  float d=length(pa-ba*h)/uR;if(d>=1.)discard;o=vC*(1.-sqrt(d));}`;

const VS_RV = `#version 300 es
precision highp float;precision highp int;layout(location=0) in vec4 aSeg;layout(location=1) in float aRank;${PROJ}
uniform float uR,uMaxRank;out vec2 vP;flat out vec4 vAB;out float vW;
void main(){vec2 q=vec2(float(gl_VertexID&1)*2.-1.,float(gl_VertexID>>1)*2.-1.);vec3 A=proj(aSeg.xy),B=proj(aSeg.zw);
 if(min(A.z,B.z)<0.||aRank>uMaxRank){gl_Position=vec4(9.,9.,9.,1.);return;}
 vec2 d=B.xy-A.xy;float l=length(d);d=l>1e-4?d/l:vec2(1.,0.);vec2 n=vec2(-d.y,d.x);vW=uR*mix(1.,.5,clamp(aRank/7.,0.,1.));float r=vW+1.;
 vP=(q.x<0.?A.xy:B.xy)+d*q.x*r+n*q.y*r;vAB=vec4(A.xy,B.xy);gl_Position=vec4(vP/uHalf,0.,1.);}`;
const FS_RV = `#version 300 es
precision highp float;in vec2 vP;flat in vec4 vAB;in float vW;uniform vec4 uCol;out vec4 o;
void main(){vec2 pa=vP-vAB.xy,ba=vAB.zw-vAB.xy;float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.);float d=length(pa-ba*h);
 float a=uCol.a*(1.-smoothstep(vW-.6,vW+.6,d));o=vec4(uCol.rgb*a,a);}`;

// The big river network. uKind: 0 light on dark, 1 light paper, 2 pen line, 3 the paper inside a wide pen line.
const VS_FL = `#version 300 es
precision highp float;precision highp int;layout(location=0) in vec4 aSeg;layout(location=1) in uvec4 aMeta;${PROJ}
uniform sampler2D uId;uniform int uKind;uniform float uS,uW0,uGrow,uSoft;uniform vec3 uPal[9];out vec2 vP;flat out vec4 vAB;flat out vec4 vC;flat out vec2 vW;
void main(){
 vec2 q=vec2(float(gl_VertexID&1)*2.-1.,float(gl_VertexID>>1)*2.-1.);vec3 A=proj(aSeg.xy),B=proj(aSeg.zw);gl_Position=vec4(9.,9.,9.,1.);if(min(A.z,B.z)<0.)return;
 ivec2 m=ivec2((A.xy+B.xy)*.5+uHalf),sz=textureSize(uId,0);if(m.x>=0&&m.y>=0&&m.x<sz.x&&m.y<sz.y&&texelFetch(uId,m,0).b<.5)return; // sunk land keeps no rivers
 float h=uW0*pow(uGrow,float(aMeta.x)),a=1.,lo=uKind>1?.42:.4;if(h<lo){a=h/lo;a*=a;h=lo;}if(a<(uKind>1?.2:.06))return;if(uKind==3){if(h<1.25)return;h-=.62;}
 vec2 d=B.xy-A.xy;float l=length(d);d=l>1e-4?d/l:vec2(1.,0.);vec2 n=vec2(-d.y,d.x);float w=h*uS;if(uProj==2){float z=smoothstep(0.,.5,min(A.z,B.z));w*=mix(.35,1.,z);a*=mix(.3,1.,z);}float r=w+(uKind<2?(h*2.4+uSoft)*uS:1.);
 vec2 p=(q.x<0.?A.xy:B.xy)+(d*q.x+n*q.y)*r;vP=p;vAB=vec4(A.xy,B.xy);vC=vec4(uPal[int(aMeta.y)%9],a);vW=vec2(w,r);gl_Position=vec4(p/uHalf,0.,1.);
}`;
const FS_FL = `#version 300 es
precision highp float;precision highp int;in vec2 vP;flat in vec4 vAB;flat in vec4 vC;flat in vec2 vW;uniform int uKind;uniform float uS;out vec4 o;
void main(){vec2 pa=vP-vAB.xy,ba=vAB.zw-vAB.xy;float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.),d=length(pa-ba*h),w=vW.x;
 float core=1.-smoothstep(w-.6,w+.6,d);
 if(uKind==2){o=vec4(core*vC.a,0.,0.,core*vC.a);return;}if(uKind==3){o=vec4(0.,0.,0.,core);return;}
 float g=1.-clamp((d-w*.5)/(vW.y-w*.5),0.,1.);g*=g*g;
 if(uKind==0){float hot=smoothstep(1.1,3.4,w/uS)*(1.-clamp(d/w,0.,1.))*.55;o=vec4(max(vC.rgb*g*.62,mix(vC.rgb,vec3(1.),hot)*core)*vC.a,1.);}
 else o=vec4(1.-(1.-vC.rgb)*max(core,g*.3)*vC.a,1.);}`;

// Pen drawings of the land: one small picture each, standing on its spot
const VS_GY = `#version 300 es
precision highp float;precision highp int;layout(location=0) in vec2 aPos;layout(location=1) in vec3 aG;${PROJ}
uniform sampler2D uId;uniform float uS,uLv,uBig;out vec2 vUv;
void main(){
 gl_Position=vec4(9.,9.,9.,1.);vec3 p=proj(aPos);if(p.z<.08)return;float g=clamp(uLv+(uProj==0?0.:log2(max(cos(aPos.y*1e-4*RAD),.05)))-aG.x+1.,0.,1.);if(g<.02)return;g=g*g*(3.-2.*g);if(uProj==2)g*=mix(.45,1.,smoothstep(.08,.45,p.z));
 ivec2 m=ivec2(p.xy+uHalf),sz=textureSize(uId,0);if(m.x>=0&&m.y>=0&&m.x<sz.x&&m.y<sz.y){vec4 t=texelFetch(uId,m,0);if(t.b<.5||(t.g>.99&&t.r>.99))return;}
 vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));float w=aG.z*uS*uBig*g,id=floor(aG.y),f=aG.y-id>.25&&id>19.?1.-q.x:q.x;
 p.xy+=vec2((q.x-.5)*w,(q.y-.125)*w*.75);vUv=vec2((mod(id,8.)+f)/8.,(floor(id/8.)+1.-q.y)/6.);gl_Position=vec4(p.xy/uHalf,0.,1.);
}`;
const FS_GY = `#version 300 es
precision highp float;in vec2 vUv;uniform sampler2D uSheet;out vec4 o;void main(){o=texture(uSheet,vUv,-.35);}`;
// Dotted borders. Dots sit at fixed places along each line; zooming in lets new ones grow in between.
const VS_DT = `#version 300 es
precision highp float;precision highp int;layout(location=0) in vec4 aSeg;layout(location=1) in uvec2 aLR;layout(location=2) in vec2 aAt;${PROJ}${STATE}
uniform vec4 uDots;uniform float uS,uProvLine;out vec2 vP;flat out vec4 vD;flat out vec4 vR;
void main(){
 gl_Position=vec4(9.,9.,9.,1.);if(aLR.x>=65534u||aLR.y>=65534u)return;bool big=st(aLR.x).r!=st(aLR.y).r;float a=big?1.:uProvLine*.75;if(a<.03)return;vec3 A=proj(aSeg.xy),B=proj(aSeg.zw);if(min(A.z,B.z)<.03)return;
 vec2 d=B.xy-A.xy;float len=length(d);if(len<1e-3)return;d/=len;vec2 n=vec2(-d.y,d.x),q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1)*2.-1.);float r=(big?uDots.x:uDots.z)*uS,gap=(big?uDots.y:uDots.w)*uS,k=len/max(aAt.y,1e-6),e=log2(k/gap),s=exp2(-floor(e))*.5;
 float m=r+1.;vec2 p=mix(A.xy,B.xy,q.x)+d*(q.x*2.-1.)*m+n*q.y*m;vP=vec2(q.x*len+(q.x*2.-1.)*m,q.y*m);vD=vec4(aAt.x,k,s,len);vR=vec4(r,r*smoothstep(.35,1.,fract(e)),a,0.);gl_Position=vec4(p/uHalf,0.,1.);
}`;
const FS_DT = `#version 300 es
precision highp float;in vec2 vP;flat in vec4 vD;flat in vec4 vR;out vec4 o;
void main(){float k=floor((vD.x+clamp(vP.x,0.,vD.w)/vD.y)/vD.z+.5),c=(k*vD.z-vD.x)*vD.y;if(c<0.||c>=vD.w)discard;float r=mod(k,2.)>.5?vR.y:vR.x;if(r<.15)discard;float a=(1.-smoothstep(r-.55,r+.55,length(vec2(vP.x-c,vP.y))))*vR.z*min(1.,r*1.6);o=vec4(a,0.,0.,a);}`;

const VS_Q = `#version 300 es
precision highp float;out vec2 vUv;void main(){vUv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(vUv*2.-1.,0.,1.);}`;
const FS_C = `#version 300 es
precision highp float;precision highp int;in vec2 vUv;out vec4 o;
uniform sampler2D uId,uNear,uFar,uRelief,uNat,uNat0,uSph,uSph0,uInkT;uniform highp usampler2D uProv,uProv0;
uniform int uProj,uMode,uGrat,uHoverP;uniform vec2 uHalf,uCp,uLat0;uniform float uK,uLon0,uDpr,uRn,uFade,uPxDeg,uReliefAmt,uPaper,uGlow,uTint,uProvLine,uWaves,uPlain,uHatch,uLineW,uWash,uPen,uAged,uHatchLen,uBand,uShelf,uPale;uniform vec4 uLeaf,uRock,uProvInk;uniform vec3 uStain;
uniform vec3 uSea,uShoal,uLand,uFree,uInk,uCoast,uSel;
const float RAD=0.017453292519943295,PI=3.141592653589793;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
vec3 inv(vec2 p){ // px from centre -> lon,lat (radians), ok
  vec2 q=p/uK;
  if(uProj==0)return vec3(uLon0+q.x,2.*atan(exp(q.y+uCp.y))-PI*.5,abs(q.y+uCp.y)<3.1314?1.:0.);
  if(uProj==1){float x=q.x+uCp.x,y=q.y+uCp.y,t=y;for(int i=0;i<6;i++){float t2=t*t,t6=t2*t2*t2;t-=(t*(1.340264-.081106*t2+t6*(.000893+.003796*t2))-y)/(1.340264-.243318*t2+t6*(.006251+.034164*t2));}
    float s=sin(t)/.8660254;if(abs(s)>1.)return vec3(0.);float t2=t*t,t6=t2*t2*t2,l=.8660254*x*(1.340264-.243318*t2+t6*(.006251+.034164*t2))/cos(t);return vec3(l,asin(s),abs(l)<=PI?1.:0.);}
  float r2=dot(q,q);if(r2>1.)return vec3(0.);float z=sqrt(1.-r2);return vec3(uLon0+atan(q.x,z*uLat0.y-q.y*uLat0.x),asin(clamp(q.y*uLat0.y+z*uLat0.x,-1.,1.)),1.);
}
uvec4 st(highp usampler2D t,uint id){return texelFetch(t,ivec2(int(id&255u),int(id>>8u)),0);}
vec3 nat(sampler2D t,uint n){return texelFetch(t,ivec2(int(n&255u),int(n>>8u)),0).rgb;}
float stripe(float w){vec2 f=gl_FragCoord.xy/uDpr;float s=abs(fract((f.x+f.y)/w)-.5)*2.;return smoothstep(.5-1.4/w,.5+1.4/w,s);}
vec3 paint(highp usampler2D tp,sampler2D tn,sampler2D ts,uint id,float gN,float gS){
  uvec4 s=st(tp,id);vec3 base=s.r==0u?uFree:nat(tn,s.r);uint A=s.g&255u,B=s.b&255u;
  float la=float(s.g>>8u)/3.,lb=float(s.b>>8u)/3.;vec3 sa=texelFetch(ts,ivec2(int(A),0),0).rgb,sb=texelFetch(ts,ivec2(int(B),0),0).rgb;
  vec3 c;
  if(uMode==0){float e=uPlain>.5?1.:gN;if(uBand>0.)e=1.-smoothstep(uBand*.4,uBand,26.*(1.-gN)*(1.-gN));c=mix(base,uLand,uPaper*(1.-e*uGlow));if(s.r!=0u)c=mix(c,base*mix(1.,.82,e),e*e*uTint);}
  else{
    vec3 neutral=mix(uFree,base,.1);
    vec3 ca=A==0u?neutral:mix(neutral,sa,mix(.3,.86,la)*mix(.82,1.,gS)),cb=B==0u?ca:mix(neutral,sb,mix(.3,.86,lb));
    if(uMode==1){c=ca;if(B!=0u)c=mix(ca,cb,stripe(11.));if(A!=0u)c=mix(c,sa*.86,gN*.16);}
    else{c=mix(base,uLand,uPaper*.75);if(A!=0u){float t=stripe(12.);c=mix(c,sa,mix(.12,.42,la)*(.25+.75*t));c=mix(c,sa,gS*gS*.8);}if(B!=0u)c=mix(c,sb,stripe(12.)<.5?.6*lb+.2:0.);}
  }
  return mix(uLand,c,uWash);
}
// Noise and pen rows that belong to the map, not the screen: two sizes a factor two apart, blended while zooming
float cloud(vec2 q,float k){float e=log2(k),f=fract(e),s=exp2(floor(e));vec2 a=q*s;return mix(noise(a+7.)*.65+noise(a*2.+3.)*.35,noise(a*2.+3.)*.65+noise(a*4.+11.)*.35,f);}
float pen(vec2 q,float k,float dd,float reach){
  float e=log2(k/2.5),f=fract(e),s=exp2(-floor(e)),h=s*k,a=0.;q/=s;q.y+=(noise(q*vec2(.16,.4))-.5)*.35;
  for(int n=0;n<2;n++){float i=n==0?floor(q.y+.5):floor(q.y)+.5,on=n==0?1.:smoothstep(.15,.85,f),r=noise(vec2(q.x*.13+i*17.7,i*3.1)),l=reach*(.22+.78*r*r);a=max(a,(1.-smoothstep(.2,.95,abs(q.y-i)*h))*smoothstep(l,l*.6,dd)*on*(.62+.38*hash(vec2(i,3.))));}
  return a;}
vec3 landAt(uint id,float gN,float gS){vec3 c=paint(uProv,uNat,uSph,id,gN,gS);return uFade<1.?mix(paint(uProv0,uNat0,uSph0,id,gN,gS),c,uFade):c;}
vec3 seaAt(float g,bool lake){
  if(uShelf<=0.||lake)return mix(uSea,uShoal,lake?.55:g*g*.85);
  float dd=26.*(1.-g)*(1.-g),r=uShelf; // shallow water in soft steps, as printed atlases draw it
  return mix(uSea,uShoal,(1.-smoothstep(r*.28-.7,r*.28+.7,dd))*.42+(1.-smoothstep(r*.62-.9,r*.62+.9,dd))*.3+(1.-smoothstep(r-1.2,r+1.2,dd))*.22);}
vec3 lit(vec3 c,float s){return s<0.?c*mix(vec3(1.),vec3(.6,.6,.68),-s):mix(c,min(c*1.25+.05,1.),s*.6);}
void main(){
  vec2 p=(vUv*2.-1.)*uHalf;ivec2 px=ivec2(gl_FragCoord.xy);vec3 ll=inv(p);
  vec4 idc=texelFetch(uId,px,0),nr=texelFetch(uNear,px,0),fr=texture(uFar,vUv);
  vec4 d=uRn*(1.-nr)*(1.-nr)/uDpr; // css px to country, sphere, coast, province line
  if(ll.z<.5){ // space around the globe or outside the world outline
    vec3 bg=uSea*.55;if(uProj==2){float r=length(p)/uK;float g=exp(-(r-1.)*9.);bg=mix(uSea*.32,uShoal,g*.6);}else bg=mix(uSea,uShoal,.35);if(uPen>0.){bg=mix(uSea,uStain,.35*cloud(p/uDpr/300.,1.)+.12);if(uProj==2)bg*=mix(.72,1.,smoothstep(1.,1.22,length(p)/uK));}o=vec4(bg,1.);return;}
  uint id=uint(idc.r*255.+.5)|(uint(idc.g*255.+.5)<<8u);bool land=idc.b>.5&&id<65534u;bool lake=idc.b>.5&&!land;
  vec3 c;float shade=0.;vec4 ink=uPen>0.?texelFetch(uInkT,px,0):vec4(0.);vec2 wq=uProj==2?ll.xy:p/uK+uCp+vec2(uProj==0?uLon0:0.,0.);float wk=uK/uDpr;
  if(uReliefAmt>0.){vec2 uv=vec2(ll.x/(2.*PI)+.5,.5-ll.y/PI);float px1=max(1.,4096./360./uPxDeg);float lod=log2(px1);float e=1./4096.*max(1.,px1);
    float hx=textureLod(uRelief,uv+vec2(e,0.),lod).r-textureLod(uRelief,uv-vec2(e,0.),lod).r,hy=textureLod(uRelief,uv+vec2(0.,2.*e),lod).r-textureLod(uRelief,uv-vec2(0.,2.*e),lod).r;
    shade=clamp((hx*.75+hy*.75)*(land||fr.b>.8?7.:0.)*mix(1.,.45,smoothstep(20.,90.,uPxDeg)),-1.,1.)*uReliefAmt;}
  float gN=max(fr.r,0.),gS=max(fr.g,0.),w=uLineW*(uPen>0.?1.:mix(.72,1.,smoothstep(3.,12.,uPxDeg)));uvec4 s=land?st(uProv,id):uvec4(0u);
  shade/=1.+abs(shade)*.6;c=land?lit(landAt(id,gN,gS),shade):seaAt(fr.b,lake);
  float edge=min(d.r,uMode==0?d.b:min(d.b,d.g))*uDpr; // colours meet halfway through a pixel instead of in steps
  if(uPen<.5&&edge<.8){vec3 sum=vec3(0.);float n=0.;
    for(int i=0;i<4;i++){vec4 t=texelFetch(uId,px+ivec2(i==0?1:i==1?-1:0,i==2?1:i==3?-1:0),0);uint q=uint(t.r*255.+.5)|(uint(t.g*255.+.5)<<8u);bool L=t.b>.5&&q<65534u;
      if(L!=land||(L&&st(uProv,q).rgb!=s.rgb)){sum+=L?lit(landAt(q,1.,1.),shade):seaAt(1.,t.b>.5);n+=1.;}}
    if(n>0.)c=mix(c,sum/n,clamp(.5-edge*.62,0.,.5));}
  if(land){
    float lineP=(1.-smoothstep(.25,1.05,d.a))*uProvLine;c=mix(c,uProvInk.rgb,lineP*uProvInk.a);
    if(uMode!=0){float ls=1.-smoothstep(1.2*w,2.1*w,d.g);uint A=s.g&255u;vec3 sc=A==0u||uPale>.5?uInk:texelFetch(uSph,ivec2(int(A),0),0).rgb*.62;c=mix(c,A==0u?mix(c,uInk,.5):sc,ls);
      float ln=1.-smoothstep(.45*w,1.25*w,d.r);c=mix(c,A==0u?uInk:sc,ln*.62);}
    else if(uPen!=1.){float ln=1.-smoothstep(.55*w,1.35*w,d.r);c=mix(c,uInk,ln*.78);}
    if((s.a&1u)!=0u){float e=max(1.-smoothstep(1.6,2.8,min(d.r,d.b)),0.);c=mix(c*1.05,uSel,e);}
    if((s.a&2u)!=0u)c=mix(c,vec3(1.),.13);
    if(int(id)==uHoverP)c=mix(c,vec3(1.),.2);
    if(uPen<.5){float lc=1.-smoothstep(.35*w,1.15*w,d.b);c=mix(c,uCoast,lc*.85);}
  }else{
    float g=fr.b;
    if(uWaves>.5&&!lake){float dd=26.*(1.-g)*(1.-g);for(int i=1;i<4;i++){float q=float(i)*float(i)*1.5+1.8*float(i);c=mix(c,uCoast,(1.-smoothstep(.2,.9,abs(dd-q)))*.34/float(i));}}
    if(uGrat>0){float stp=uPxDeg<9.?15.:uPxDeg<30.?5.:uPxDeg<110.?1.:.25;vec2 gd=ll.xy/RAD/stp;vec2 f=abs(fract(gd+.5)-.5)*stp*uPxDeg;f.x*=uProj==0?1.:cos(ll.y);if(uProj==0)f.y/=max(.1,cos(ll.y));float l=1.-smoothstep(.2,1.1,min(f.x,f.y));c=mix(c,uShoal,l*.4);}
    if(uPen<.5){float lc=1.-smoothstep(.35*w,1.15*w,d.b);c=mix(c,uCoast,lc*.85);}
  }
  if(uPen>0.){
    float st=cloud(wq,wk/210.);c=mix(c,uStain,smoothstep(.5,.92,st)*uAged*.55);c*=1.-uAged*.1*smoothstep(.45,.1,st);
    if(!land){float dd=lake?0.:fr.b<=0.?99.:26.*(1.-fr.b)*(1.-fr.b);c=mix(c,uCoast,pen(wq,wk,dd,uHatchLen)*(lake?.5:.8)*(1.-ink.a));}
    c=mix(c,uLeaf.rgb,ink.g*uLeaf.a);c=mix(c,uRock.rgb,ink.b*uRock.a);
    float cw=mix(.62,1.,smoothstep(4.,18.,uPxDeg));float lc=1.-smoothstep(.5*cw,1.35*cw,d.b+(noise(gl_FragCoord.xy/uDpr*.11)-.5)*.6);c=mix(c,uCoast,lc*(1.-ink.a*.6));c=mix(c,uInk,min(1.,ink.r)*.93);
    vec2 v=vUv*2.-1.;c=mix(c,c*uStain*1.12,uAged*.42*smoothstep(.6,1.7,dot(v,v)));}
  if(uProj==2){float r=length(p)/uK;float z=sqrt(max(0.,1.-r*r));c*=mix(.62,1.05,smoothstep(0.,.75,z));c=mix(c,uShoal,pow(1.-z,5.)*.5);}
  c+=(noise(gl_FragCoord.xy/uDpr*.9)-.5)*uHatch;
  o=vec4(c,1.);
}`;

// Shaders are handed to the driver at once and only asked about when first used, so it can prepare them
// next to each other while the map data is still coming in. On Windows that saves the longest wait.
class Program {
  constructor(gl, vs, fs) {
    this.gl = gl;
    this.p = gl.createProgram();
    this.parts = [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ].map(([type, src]) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(this.p, sh);
      return sh;
    });
    gl.linkProgram(this.p);
    this.found = null;
  }
  get u() {
    // the uniforms by name
    if (this.found) return this.found;
    const { gl, p } = this;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error('shader: ' + this.parts.map(sh => gl.getShaderInfoLog(sh)).join(' ') + gl.getProgramInfoLog(p));
    this.found = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const { name } = gl.getActiveUniform(p, i);
      this.found[name] = gl.getUniformLocation(p, name);
    }
    return this.found;
  }
}

/* ---------- which parts of the map are on screen ---------- */
const RAD = Math.PI / 180,
  U = 1e-4 * RAD; // map units to radians
const direction = (x, y) => [Math.cos(y) * Math.cos(x), Math.cos(y) * Math.sin(x), Math.sin(y)];
function boundsOf(bb) {
  // of a box in map units: the box itself, its outline on the equal area map and a cap around it on the globe
  if (!(bb[0] <= bb[2])) return null;
  const [x0, y0, x1, y1] = bb,
    ee = [Infinity, 0, -Infinity, 0],
    lats = y0 < 0 && y1 > 0 ? [y0, 0, y1] : [y0, y1];
  for (const x of [x0, x1])
    for (const y of lats) {
      const q = view.eeFwd(x * 1e-4, y * 1e-4);
      ee[0] = Math.min(ee[0], q[0]);
      ee[2] = Math.max(ee[2], q[0]);
      if (y === y0) ee[1] = q[1];
      if (y === y1) ee[3] = q[1];
    }
  const mid = direction(((x0 + x1) / 2) * U, ((y0 + y1) / 2) * U);
  let far = (x1 - x0) * U > 2 ? -1 : 1;
  for (let i = 0; i <= 4; i++)
    for (let j = 0; j <= 4; j++) {
      const q = direction((x0 + ((x1 - x0) * i) / 4) * U, (y0 + ((y1 - y0) * j) / 4) * U);
      far = Math.min(far, mid[0] * q[0] + mid[1] * q[1] + mid[2] * q[2]);
    }
  return { bb, ee, mid, reach: Math.acos(Math.max(-1, far)) + 0.02 };
}

export class Renderer {
  constructor(canvas) {
    this.cv = canvas;
    const gl = (this.gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    }));
    if (!gl) throw new Error('no-webgl2');
    this.p = {
      id: new Program(gl, VS_ID, FS_ID),
      ln: new Program(gl, VS_LN, FS_LN),
      rv: new Program(gl, VS_RV, FS_RV),
      fl: new Program(gl, VS_FL, FS_FL),
      gy: new Program(gl, VS_GY, FS_GY),
      dt: new Program(gl, VS_DT, FS_DT),
      c: new Program(gl, VS_Q, FS_C),
    };
    this.chunks = [[], [], []];
    this.tri = [];
    this.extra = null;
    this.shoreChunk = null;
    this.empty = gl.createVertexArray();
    this.tex = {
      prov: this.dataTex(gl.RGBA16UI, 256, 256),
      prov0: this.dataTex(gl.RGBA16UI, 256, 256),
      nat: this.dataTex(gl.RGBA8, 256, 16),
      nat0: this.dataTex(gl.RGBA8, 256, 16),
      sph: this.dataTex(gl.RGBA8, 256, 1),
      sph0: this.dataTex(gl.RGBA8, 256, 1),
    };
    this.relief = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.relief);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));
    this.hasRelief = false;
    this.landRev = 0; // counts changes to the land, so the picture of provinces is only drawn again when it has to be
    this.idsFor = '';
    this.clip = {};
  }
  dataTex(fmt, w, h) {
    const gl = this.gl,
      t = gl.createTexture(),
      ui = fmt === gl.RGBA16UI;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    return { t, w, h, ui };
  }
  ready() {
    for (const k of ['id', 'ln', 'c']) this.p[k].u; // throws when this device cannot run them
  }
  upload(name, data, count) {
    // count: entries in use, the rows after them are left alone
    const gl = this.gl,
      x = this.tex[name];
    gl.bindTexture(gl.TEXTURE_2D, x.t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      x.w,
      Math.min(x.h, Math.ceil(count / x.w)),
      x.ui ? gl.RGBA_INTEGER : gl.RGBA,
      x.ui ? gl.UNSIGNED_SHORT : gl.UNSIGNED_BYTE,
      data,
    );
  }
  setRelief(img) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.relief);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.hasRelief = true;
  }
  setExtras(lakes, rivers) {
    // flat ring polygons already triangulated, river segments
    const gl = this.gl;
    if (this.extra?.from === lakes) return;
    if (this.extra) {
      for (const b of this.extra.bufs) gl.deleteBuffer(b);
      for (const a of [this.extra.L.vao, this.extra.R.vao]) gl.deleteVertexArray(a);
    }
    const bufs = [],
      L = { vao: gl.createVertexArray(), n: lakes.i.length };
    gl.bindVertexArray(L.vao);
    bufs.push(this.buf(gl.ARRAY_BUFFER, lakes.v));
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribI4ui(1, LAKE, 0, 0, 0);
    bufs.push(this.buf(gl.ELEMENT_ARRAY_BUFFER, lakes.i));
    const R = { vao: gl.createVertexArray(), n: rivers.length / 5 };
    gl.bindVertexArray(R.vao);
    bufs.push(this.buf(gl.ARRAY_BUFFER, new Float32Array(rivers)));
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    this.extra = { L, R, bufs, from: lakes };
    this.shoreChunk = this.segChunk(this.shoreChunk, lakes.shore);
    this.landRev++;
  }
  setFlow(lists) {
    // lists of [ax, ay, bx, by, class, colour]*. Stored cell by cell, inside a cell the small streams first,
    // so a view only draws the cells it shows and the streams wide enough to see.
    const gl = this.gl,
      n = lists.reduce((m, l) => m + l.length / 6, 0),
      slot = new Uint16Array(n),
      at = new Uint32Array(CELLS * 16 + 1),
      box = Array.from({ length: CELLS }, () => [Infinity, Infinity, -Infinity, -Infinity]);
    let i = 0;
    for (const s of lists)
      for (let a = 0; a < s.length; a += 6) {
        const cell = cellOf((s[a] + s[a + 2]) / 2, (s[a + 1] + s[a + 3]) / 2),
          b = box[cell];
        slot[i] = cell * 16 + s[a + 4];
        at[slot[i++] + 1]++;
        b[0] = Math.min(b[0], s[a], s[a + 2]);
        b[1] = Math.min(b[1], s[a + 1], s[a + 3]);
        b[2] = Math.max(b[2], s[a], s[a + 2]);
        b[3] = Math.max(b[3], s[a + 1], s[a + 3]);
      }
    for (let c = 0; c < CELLS * 16; c++) at[c + 1] += at[c];
    const ab = new ArrayBuffer(n * 20),
      f = new Float32Array(ab),
      u = new Uint8Array(ab),
      next = at.slice();
    i = 0;
    for (const s of lists)
      for (let a = 0; a < s.length; a += 6) {
        const k = next[slot[i++]]++;
        f[k * 5] = s[a];
        f[k * 5 + 1] = s[a + 1];
        f[k * 5 + 2] = s[a + 2];
        f[k * 5 + 3] = s[a + 3];
        u[k * 20 + 16] = s[a + 4];
        u[k * 20 + 17] = s[a + 5];
      }
    if (!this.flow) {
      this.flow = { vao: gl.createVertexArray(), b: gl.createBuffer() };
      gl.bindVertexArray(this.flow.vao);
      gl.enableVertexAttribArray(0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribDivisor(0, 1);
      gl.vertexAttribDivisor(1, 1);
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.flow.b);
    gl.bufferData(gl.ARRAY_BUFFER, ab, gl.STATIC_DRAW);
    Object.assign(this.flow, { n, at, cells: box.map(boundsOf) });
  }
  drawFlow(kinds, S, dpr, wraps) {
    const gl = this.gl,
      F = this.flow;
    if (!F?.n) return;
    const pr = this.p.fl,
      u = pr.u,
      z = Math.pow(view.pxPerDeg / 5, S.flowZoom ?? 0.5),
      w0 = S.flowWidth * z,
      grow = S.flowGrow;
    gl.useProgram(pr.p);
    this.camera(pr, dpr);
    this.bindTex(pr, 'uId', 0, this.tId.t);
    gl.uniform1f(u.uS, dpr);
    gl.uniform1f(u.uGrow, grow);
    gl.uniform1f(u.uSoft, S.flowSoft ?? 3);
    gl.uniform1f(u.uW0, w0);
    gl.uniform3fv(u['uPal[0]'], (S.flow || []).flatMap(rgb).concat(new Array(27).fill(0)).slice(0, 27));
    let c0 = 0;
    while (c0 < 15 && w0 * grow ** c0 < 0.1) c0++;
    gl.bindVertexArray(F.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, F.b);
    for (const k of kinds) {
      gl.uniform1i(u.uKind, k);
      for (const w of wraps) {
        gl.uniform1f(u.uWrap, w);
        F.cells.forEach((c, i) => {
          const from = F.at[i * 16 + c0],
            n = F.at[i * 16 + 16] - from;
          if (!n || !this.visible(c, w)) return;
          gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, from * 20);
          gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, 20, from * 20 + 16);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
        });
      }
    }
  }
  setGlyphs(g) {
    // from place() in ink.js: [x, y, level, picture, size]*
    const gl = this.gl;
    if (!this.glyph) {
      const o = (this.glyph = { vao: gl.createVertexArray(), b: gl.createBuffer(), sheet: gl.createTexture() });
      gl.bindVertexArray(o.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, o.b);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
      gl.vertexAttribDivisor(0, 1);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
      gl.vertexAttribDivisor(1, 1);
      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D, o.sheet);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawSheet());
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glyph.b);
    gl.bufferData(gl.ARRAY_BUFFER, g.a, gl.DYNAMIC_DRAW);
    this.glyph.n = g.n;
  }
  drawInk(S, o, dpr, wraps, lod) {
    // everything a pen draws on land goes into one picture, back to front
    const gl = this.gl,
      t = this.target('tInk', this.tId.w, this.tId.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.f);
    gl.viewport(0, 0, t.w, t.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (o.layers.flow) this.drawFlow([2, 3], S, dpr, wraps);
    if (o.layers.glyphs && this.glyph?.n) {
      const pr = this.p.gy,
        u = pr.u;
      gl.useProgram(pr.p);
      this.camera(pr, dpr);
      this.bindTex(pr, 'uId', 0, this.tId.t);
      this.bindTex(pr, 'uSheet', 1, this.glyph.sheet);
      gl.uniform1f(u.uS, dpr);
      gl.uniform1f(u.uLv, Math.log2(view.pxPerDeg * S0));
      gl.uniform1f(u.uBig, S.glyph * Math.min(1, 0.62 + 0.38 * Math.max(0, Math.log2(view.pxPerDeg / 4) / 2)));
      gl.bindVertexArray(this.glyph.vao);
      for (const w of wraps) {
        gl.uniform1f(u.uWrap, w);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.glyph.n);
      }
    }
    if (S.dots) {
      const pr = this.p.dt,
        u = pr.u;
      gl.useProgram(pr.p);
      this.camera(pr, dpr);
      this.bindTex(pr, 'uProv', 0, this.tex.prov.t);
      gl.uniform4fv(u.uDots, S.dots);
      gl.uniform1f(u.uS, dpr);
      gl.uniform1f(u.uProvLine, this.provLine(o));
      for (const w of wraps) {
        gl.uniform1f(u.uWrap, w);
        for (const c of this.chunks[lod])
          if (c && c.n && this.visible(c.at, w)) {
            gl.bindVertexArray(c.vao);
            gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, c.n);
          }
      }
    }
    gl.disable(gl.BLEND);
  }
  provLine(o) {
    return o.layers.provs ? Math.min(1, Math.max(o.layers.provsMin || 0, (view.pxPerDeg - 5) / 14)) : 0;
  }
  buf(t, d) {
    const gl = this.gl,
      b = gl.createBuffer();
    gl.bindBuffer(t, b);
    gl.bufferData(t, d, gl.STATIC_DRAW);
    return b;
  }
  sync(mesh) {
    // refresh GPU copies of the chunks that changed
    const gl = this.gl;
    this.landRev++;
    mesh.lods.forEach((cells, l) =>
      cells.forEach((c, k) => {
        if (!c.dirty) return;
        c.dirty = false;
        this.chunks[l][k] = this.segChunk(this.chunks[l][k], c.s);
      }),
    );
    mesh.tris.forEach((c, k) => {
      if (!c.dirty) return;
      c.dirty = false;
      let nv = 0,
        ni = 0;
      const T = [];
      for (const id of c.ids) {
        const t = mesh.tri(id);
        T.push([id, t]);
        nv += t.v.length / 2;
        ni += t.i.length;
      }
      const vb = new ArrayBuffer(nv * 12),
        f = new Float32Array(vb),
        u = new Uint32Array(vb),
        ib = new Uint32Array(ni);
      let v = 0,
        i = 0;
      const bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [id, t] of T) {
        const b0 = v;
        for (let q = 0; q < t.v.length; q += 2) {
          const x = t.v[q],
            y = t.v[q + 1];
          f[v * 3] = x;
          f[v * 3 + 1] = y;
          u[v * 3 + 2] = id;
          v++;
          if (x < bb[0]) bb[0] = x;
          if (x > bb[2]) bb[2] = x;
          if (y < bb[1]) bb[1] = y;
          if (y > bb[3]) bb[3] = y;
        }
        for (let q = 0; q < t.i.length; q++) ib[i++] = t.i[q] + b0;
      }
      let o = this.tri[k];
      if (!o) {
        o = this.tri[k] = { vao: gl.createVertexArray(), vb: gl.createBuffer(), ib: gl.createBuffer() };
        gl.bindVertexArray(o.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, o.vb);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 12, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribIPointer(1, 1, gl.UNSIGNED_INT, 12, 8);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, o.ib);
      }
      gl.bindVertexArray(o.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, o.vb);
      gl.bufferData(gl.ARRAY_BUFFER, vb, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, o.ib);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ib, gl.DYNAMIC_DRAW);
      gl.bindVertexArray(null);
      o.n = ni;
      o.at = boundsOf(bb);
    });
  }
  segChunk(o, s) {
    const gl = this.gl,
      n = s.length / 6,
      ab = new ArrayBuffer(n * 28),
      f = new Float32Array(ab),
      u = new Uint16Array(ab),
      bb = [Infinity, Infinity, -Infinity, -Infinity];
    let at = 0;
    for (let i = 0; i < n; i++) {
      const a = i * 6,
        b = i * 7;
      f[b] = s[a];
      f[b + 1] = s[a + 1];
      f[b + 2] = s[a + 2];
      f[b + 3] = s[a + 3];
      u[b * 2 + 8] = s[a + 4];
      u[b * 2 + 9] = s[a + 5];
      if (!i || s[a] !== s[a - 4] || s[a + 1] !== s[a - 3]) at = 0;
      const dx = (s[a + 2] - s[a]) * 1e-4,
        dy = ((s[a + 3] - s[a + 1]) * 1e-4) / Math.max(0.05, Math.cos(s[a + 1] * U)),
        l = Math.sqrt(dx * dx + dy * dy);
      f[b + 5] = at;
      f[b + 6] = l;
      at += l; // place along the line and length, for dotted borders
      for (const q of [0, 2]) {
        const x = s[a + q],
          y = s[a + q + 1];
        if (x < bb[0]) bb[0] = x;
        if (x > bb[2]) bb[2] = x;
        if (y < bb[1]) bb[1] = y;
        if (y > bb[3]) bb[3] = y;
      }
    }
    if (!o) {
      o = { vao: gl.createVertexArray(), b: gl.createBuffer() };
      gl.bindVertexArray(o.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, o.b);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 28, 0);
      gl.vertexAttribDivisor(0, 1);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribIPointer(1, 2, gl.UNSIGNED_SHORT, 28, 16);
      gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 28, 20);
      gl.vertexAttribDivisor(2, 1);
      gl.bindVertexArray(null);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, o.b);
    gl.bufferData(gl.ARRAY_BUFFER, ab, gl.DYNAMIC_DRAW);
    o.n = n;
    o.at = boundsOf(bb);
    return o;
  }
  target(name, w, h, linear) {
    const gl = this.gl;
    let t = this[name];
    if (t && t.w === w && t.h === h) return t;
    if (t) {
      gl.deleteTexture(t.t);
      gl.deleteFramebuffer(t.f);
    }
    this.idsFor = '';
    t = this[name] = { w, h, t: gl.createTexture(), f: gl.createFramebuffer() };
    gl.bindTexture(gl.TEXTURE_2D, t.t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    const m = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, m);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, m);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.t, 0);
    return t;
  }
  camera(pr, s) {
    // s = device px per css px in this pass
    const gl = this.gl,
      u = pr.u,
      v = view,
      gx = Math.round(v.lon * 1e4),
      gy = Math.round(v.lat * 1e4),
      la = v.lat * RAD;
    gl.uniform1i(u.uProj, v.proj);
    gl.uniform2f(u.uCg, gx, gy);
    gl.uniform2f(u.uCf, v.lon * 1e4 - gx, v.lat * 1e4 - gy);
    gl.uniform2f(u.uHalf, (v.w * s) / 2, (v.h * s) / 2);
    gl.uniform1f(u.uK, v.k * s);
    const c = this.cp();
    gl.uniform2f(u.uCp, c[0], c[1]);
    gl.uniform2f(u.uLat0, Math.sin(la), Math.cos(la));
    gl.uniform1f(u.uSecT, 1 / Math.cos(la));
    gl.uniform1f(u.uTanT, Math.tan(la));
  }
  cp() {
    return view.proj === 0 ? [0, view.mercY(view.lat)] : view.proj === 1 ? view.eeFwd(view.lon, view.lat) : [0, 0];
  }
  wraps() {
    if (view.proj !== 0) return [0];
    const half = view.w / 2 / view.pxPerDeg,
      o = [];
    for (let k = -2; k <= 2; k++)
      if (180 + k * 360 > view.lon - half && -180 + k * 360 < view.lon + half) o.push(k * 360);
    return o;
  }
  aim() {
    // what the screen shows, worked out once per picture. 30 px extra for lines and glow from outside
    const { proj, w, h, k, lon, lat } = view,
      hw = (w / 2 + 30) / k,
      hh = (h / 2 + 30) / k,
      c = this.cp();
    if (proj === 0) {
      const lat = y => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / U;
      this.clip = { x0: lon * 1e4 - hw / U, x1: lon * 1e4 + hw / U, y0: lat(c[1] - hh), y1: lat(c[1] + hh) };
    } else if (proj === 1) this.clip = { x0: c[0] - hw, x1: c[0] + hw, y0: c[1] - hh, y1: c[1] + hh };
    else this.clip = { dir: direction(lon * RAD, lat * RAD), reach: Math.asin(Math.min(1, Math.hypot(hw, hh))) };
  }
  visible(at, wrap) {
    if (!at) return false;
    const c = this.clip;
    if (view.proj === 2) {
      const m = at.mid,
        d = c.dir,
        a = at.reach + c.reach;
      return a >= Math.PI || m[0] * d[0] + m[1] * d[1] + m[2] * d[2] >= Math.cos(a);
    }
    const b = view.proj === 0 ? at.bb : at.ee,
      x = wrap * 1e4;
    return b[2] + x >= c.x0 && b[0] + x <= c.x1 && b[1] <= c.y1 && b[3] >= c.y0;
  }
  bindTex(pr, name, unit, t) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.uniform1i(pr.u[name], unit);
  }
  drawIds(o, t, dpr, wraps) {
    // painting changes who owns a province, not where it is: then this picture is still good
    const gl = this.gl,
      key = [view.proj, view.lon, view.lat, view.k, t.w, t.h, this.landRev, !!o.layers.lakes].join();
    if (this.idsFor === key) return;
    this.idsFor = key;
    const pr = this.p.id;
    gl.useProgram(pr.p);
    this.camera(pr, dpr);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.f);
    gl.viewport(0, 0, t.w, t.h);
    gl.disable(gl.BLEND);
    gl.clear(gl.COLOR_BUFFER_BIT);
    for (const w of wraps) {
      gl.uniform1f(pr.u.uWrap, w);
      for (const c of this.tri)
        if (c && c.n && this.visible(c.at, w)) {
          gl.bindVertexArray(c.vao);
          gl.drawElements(gl.TRIANGLES, c.n, gl.UNSIGNED_INT, 0);
        }
      if (o.layers.lakes && this.extra) {
        gl.bindVertexArray(this.extra.L.vao);
        gl.vertexAttribI4ui(1, LAKE, 0, 0, 0);
        gl.drawElements(gl.TRIANGLES, this.extra.L.n, gl.UNSIGNED_INT, 0);
      }
    }
  }
  // o: {mode, style, fade, hover, layers, dpr, composeOnly}
  render(o) {
    const gl = this.gl,
      dpr = o.dpr || view.dpr,
      W = Math.max(1, Math.round(view.w * dpr)),
      H = Math.max(1, Math.round(view.h * dpr));
    if (this.cv.width !== W || this.cv.height !== H) {
      this.cv.width = W;
      this.cv.height = H;
    }
    const FS = 4,
      fw = Math.max(1, Math.ceil(W / FS)),
      fh = Math.max(1, Math.ceil(H / FS)),
      id = this.target('tId', W, H),
      near = this.target('tNear', W, H),
      far = this.target('tFar', fw, fh, true),
      wraps = this.wraps();
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    this.aim();
    if (!o.composeOnly) {
      this.drawIds(o, id, dpr, wraps);
      const pr = this.p.ln;
      gl.useProgram(pr.p);
      this.bindTex(pr, 'uProv', 0, this.tex.prov.t);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      gl.blendFunc(gl.ONE, gl.ONE);
      const ppd = view.pxPerDeg * dpr,
        lod = (this.lod = ppd > 26 ? 0 : ppd > 6.5 ? 1 : 2);
      const lines = (t, s, r, mode, l) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.f);
        gl.viewport(0, 0, t.w, t.h);
        gl.clear(gl.COLOR_BUFFER_BIT);
        this.camera(pr, s);
        gl.uniform1f(pr.u.uR, r);
        gl.uniform1f(pr.u.uMode, mode);
        for (const w of wraps) {
          gl.uniform1f(pr.u.uWrap, w);
          const cs = o.layers.lakes && mode < 0.5 ? [...this.chunks[l], this.shoreChunk] : this.chunks[l];
          for (const c of cs)
            if (c && c.n && this.visible(c.at, w)) {
              gl.bindVertexArray(c.vao);
              gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, c.n);
            }
        }
      };
      this.rn = 5 * dpr;
      lines(near, dpr, this.rn, 0, lod);
      lines(far, dpr / FS, (26 * dpr) / FS, 1, lod);
      gl.disable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
    }
    if (o.style.pen && (!o.composeOnly || this.inked !== o.style)) this.drawInk(o.style, o, dpr, wraps, this.lod);
    this.inked = o.style.pen ? o.style : null;
    const pr = this.p.c,
      u = pr.u,
      S = o.style;
    gl.useProgram(pr.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.bindVertexArray(this.empty);
    this.bindTex(pr, 'uId', 0, id.t);
    this.bindTex(pr, 'uNear', 1, near.t);
    this.bindTex(pr, 'uFar', 2, far.t);
    this.bindTex(pr, 'uRelief', 3, this.relief);
    this.bindTex(pr, 'uNat', 4, this.tex.nat.t);
    this.bindTex(pr, 'uNat0', 5, this.tex.nat0.t);
    this.bindTex(pr, 'uSph', 6, this.tex.sph.t);
    this.bindTex(pr, 'uSph0', 7, this.tex.sph0.t);
    this.bindTex(pr, 'uProv', 8, this.tex.prov.t);
    this.bindTex(pr, 'uProv0', 9, this.tex.prov0.t);
    const c = this.cp(),
      la = (view.lat * Math.PI) / 180;
    gl.uniform1i(u.uProj, view.proj);
    gl.uniform1i(u.uMode, o.mode);
    gl.uniform1i(u.uGrat, o.layers.grid ? 1 : 0);
    gl.uniform1i(u.uHoverP, o.hover ?? -1);
    gl.uniform2f(u.uHalf, W / 2, H / 2);
    gl.uniform2f(u.uCp, c[0], c[1]);
    gl.uniform2f(u.uLat0, Math.sin(la), Math.cos(la));
    gl.uniform1f(u.uK, view.k * dpr);
    gl.uniform1f(u.uLon0, (view.lon * Math.PI) / 180);
    gl.uniform1f(u.uDpr, dpr);
    gl.uniform1f(u.uRn, this.rn);
    gl.uniform1f(u.uFade, o.fade ?? 1);
    gl.uniform1f(u.uPxDeg, view.pxPerDeg);
    gl.uniform1f(u.uReliefAmt, o.layers.relief && this.hasRelief ? S.relief : 0);
    gl.uniform1f(u.uPaper, S.paper);
    gl.uniform1f(u.uGlow, S.glow);
    gl.uniform1f(u.uTint, S.tint);
    gl.uniform1f(u.uWaves, S.waves ? 1 : 0);
    gl.uniform1f(u.uPlain, S.plain ? 1 : 0);
    gl.uniform1f(u.uHatch, S.grain);
    gl.uniform1f(u.uLineW, S.line);
    gl.uniform1f(u.uWash, (o.mode ? S.sphereWash : S.wash) ?? S.wash ?? 1);
    this.bindTex(pr, 'uInkT', 10, S.pen ? this.tInk.t : null);
    gl.uniform1f(u.uPen, S.pen || 0);
    gl.uniform1f(u.uAged, S.aged || 0);
    gl.uniform1f(u.uHatchLen, S.hatch || 0);
    gl.uniform3fv(u.uStain, rgb(S.stain || S.land));
    gl.uniform4f(u.uLeaf, ...rgb(S.leaf?.[0] || S.land), S.leaf?.[1] || 0);
    gl.uniform4f(u.uRock, ...rgb(S.rock?.[0] || S.land), S.rock?.[1] || 0);
    gl.uniform1f(u.uProvLine, this.provLine(o));
    gl.uniform4f(u.uProvInk, ...rgb(S.prov?.[0] || S.ink), S.prov?.[1] ?? (S.pen === 1 ? 0 : 0.34));
    gl.uniform1f(u.uPale, S.pale ? 1 : 0); // borders in light ink on dark land
    gl.uniform1f(u.uBand, (S.band || 0) * Math.min(1, 0.4 + view.pxPerDeg / 30));
    gl.uniform1f(u.uShelf, (S.shelf || 0) * Math.min(1, 0.4 + view.pxPerDeg / 30));
    for (const k of ['Sea', 'Shoal', 'Land', 'Free', 'Ink', 'Coast', 'Sel'])
      gl.uniform3fv(u['u' + k], rgb(S[k.toLowerCase()]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (S.flow && o.layers.flow) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.blendEquation(S.flowLight ? gl.MIN : gl.MAX);
      this.drawFlow([S.flowLight ? 1 : 0], S, dpr, wraps);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
    } else if (!S.pen && o.layers.rivers && this.extra?.R.n) {
      const r = this.p.rv;
      gl.useProgram(r.p);
      this.camera(r, dpr);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const q = rgb(S.river || S.sea);
      gl.uniform4f(r.u.uCol, q[0], q[1], q[2], 0.8);
      gl.uniform1f(r.u.uR, Math.min(1.5, 0.55 + view.pxPerDeg / 60) * dpr);
      gl.uniform1f(r.u.uMaxRank, view.pxPerDeg < 6 ? 2.5 : view.pxPerDeg < 12 ? 4.5 : 9);
      gl.bindVertexArray(this.extra.R.vao);
      for (const w of wraps) {
        gl.uniform1f(r.u.uWrap, w);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.extra.R.n);
      }
      gl.disable(gl.BLEND);
    }
    gl.bindVertexArray(null);
  }
}
const cache = new Map();
export function rgb(h) {
  let c = cache.get(h);
  if (!c) {
    c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
    cache.set(h, c);
  }
  return c;
}
