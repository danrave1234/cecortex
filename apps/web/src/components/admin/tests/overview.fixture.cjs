// Bundle the real overview with synthetic rows and no server dependencies.
const { createRequire } = require("node:module");
const path = require("node:path");
const vitest = createRequire(require.resolve("vitest/package.json"));
const esbuild = createRequire(vitest.resolve("vite/package.json"))("esbuild");

const mocks = `
  export default function Link(props) { return <a {...props} />; }
  export const LOW_BALANCE_SAVER_CREDITS = 5;
  export async function requireAdmin() {
    if (location.hash === "#denied") throw Error("Denied");
    return {email:"admin@example.test"};
  }
  export async function readiness(){return {signup:'Unknown',google:'Missing',android:'Missing',ios:'Missing',calls:'Missing'}}
  export async function loadAdminOverview() {
    window.reads++;
    const workspaces = ["Café North", "Bay Studio", "West", "East"].map((name,i) => ({
      tenantId:"tenant-"+i, name, slug:i===0?"north-shop":name.toLowerCase(),
      members:1, ownerEmail:i===0?"a".repeat(65)+"@example.test":null,
      credits:{balance:[20,2,0,NaN][i],granted:25}, allowance:{locked:i===2},
      used:{modelReplies:[2,12,0,4][i],serverListeningSeconds:[121,6,0,0][i]},
      costThisMonthUsd:[0.001,1.51,0,20][i],costAllTimeUsd:21, lastActiveAt:null
    }));
    return {partial:true,totals:{workspaces:4,users:2,outOfCredits:1,repliesToday:0,costThisMonthUsd:22,costByProvider:[]},
      workspaces:location.hash==="#empty"?[]:workspaces,
      users:["Mira","Kai"].map((username,i)=>({id:i,email:username+"@example.test",username,provider:i?"email":"google",workspace:i?null:"Bay Studio",confirmed:!i}))};
  }
  export async function addCreditsAction(_,data) {
    window.writes.push(Object.fromEntries(data));
    return {error:null,notice:"Added"};
  }
  export async function createAccountAction() { throw Error("Unexpected account action"); }
`;
esbuild.build({
  stdin:{contents:`
    import {createRoot} from "react-dom/client";
    import Page from "../../app/admin/page";
    window.reads=0; window.writes=[];
    const root=createRoot(document.getElementById("root"));
    Page().then(tree=>root.render(tree)).catch(error=>document.body.textContent=error.message);
  `, resolveDir:path.resolve(__dirname,".."),loader:"tsx"},
  bundle:true,write:false,platform:"browser",jsx:"automatic",minify:true,
  loader:{".css":"empty"},
  plugins:[{name:"mock-admin",setup(build){
    build.onResolve({filter:/^(next\/link|@cecortex\/domain|.*\/admin\/(actions|access|data|readiness))$/},()=>({path:"mock",namespace:"fixture"}));
    build.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:mocks,resolveDir:__dirname,loader:"tsx"}));
  }}]
}).then(result=>process.stdout.write(result.outputFiles[0].text));
