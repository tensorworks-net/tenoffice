cd ~/tenoffice/repo && rm -rf ~/tenoffice/tmp/doc/prof && mkdir -p ~/tenoffice/tmp/doc/prof && node --cpu-prof --cpu-prof-dir=$HOME/tenoffice/tmp/doc/prof test/doc.corpus.ts "$1" | tail -8
node -e '
const fs=require("fs"),d=process.env.HOME+"/tenoffice/tmp/doc/prof/",p=JSON.parse(fs.readFileSync(d+fs.readdirSync(d)[0]));
const self={},by=new Map(p.nodes.map(n=>[n.id,n]));p.samples.forEach((s,i)=>{const n=by.get(s),k=n.callFrame.functionName+" "+n.callFrame.url.split("/").slice(-2).join("/")+":"+n.callFrame.lineNumber;self[k]=(self[k]||0)+p.timeDeltas[i]/1000});
Object.entries(self).sort((a,b)=>b[1]-a[1]).slice(0,14).forEach(([k,v])=>console.log(Math.round(v),k))'
