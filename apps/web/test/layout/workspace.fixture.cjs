// Bundle the real workspace in memory. Use the esbuild already installed by Vitest's Vite.
const { createRequire } = require("node:module");
const path = require("node:path");
const vitest = createRequire(require.resolve("vitest/package.json"));
const esbuild = createRequire(vitest.resolve("vite/package.json"))("esbuild");

const entry = `
  import { createRoot } from "react-dom/client";
  import { WorkspaceFoundationConsole } from "./src/components/WorkspaceFoundationConsole";
  const params = new URLSearchParams(location.search);
  const workspace = {
    tenant: { name: "Harbour Street Studio and Design Company", slug: "studio" },
    assistant: { assistantName: "Cece" }, preferences: {},
    branding: { primaryColor: "#84c9b0", accentColor: "#c4ebff" },
  };
  window.fetch = async (url) => params.has("mock-google") && url.startsWith("/api/connections?")
    ? Response.json({google: {available:true, missing:[], status: {connected:params.get("mock-google")==="on", email:null, status:"active", complete:true}}})
    : params.has("mock-settings") && url.startsWith("/api/cece/workspace-settings?")
    ? Response.json({userRole:"Owner", models:[], canChangeModel:false,
        settings:{businessProfile:"Salon", assistantPurpose:"", speechLanguage:"en", creditSaver:false,
          voiceEngine:null, voiceId:null, listeningEngine:"standard", chatModel:null}})
    : params.has("mock-mic-options") && url === "/api/cece/config"
    ? Response.json({hasOpenAiKey:true,voicebox:{reachable:false},elevenlabs:{voices:[]}})
    : new Response(null, { status: 503 });
  createRoot(document.querySelector("#root")).render(
    <WorkspaceFoundationConsole workspaces={[workspace]} credits={{ balance: 25 }}
      viewer={{ fullName: "Alex", email: "alex@example.test", isAdmin: !params.has("member") }} />
  );
`;

// No speech initialization, device registration, sign-out or remote integrations.
// Keep the trailing control's real layout classes alongside the actual composer.
const stubs = `
  export default function Link(props) { return <a {...props} />; }
  export const ceceSpeech = new Proxy({}, {get: (_, name) => (...args) => {
    if(window.voiceQA){
      if(name==='armCapture')return true;
      if(name==='watchForInterruption')return ()=>{};
      if(name==='listen'){window.listens.push(args[0]);return {cancel(){},stop(){}}}
      if(name==='speak'){window.answers.push({...args[1],line:args[0]});args[1].onStart?.();return Promise.resolve()}
    }
    if (["unlockAudio", "speak", "playBase64Audio", "listen"].includes(name)) window.audioCalls?.push(name);
    return 0;
  }});
  export const checkOnDeviceSpeech = async () => "unavailable";
  export const installOnDeviceSpeech = checkOnDeviceSpeech;
  export const finishPhoneRegistration = () => { throw Error("Unexpected sign-out"); };
  export const useCeceCalls = () => ({activeCall: null});
  export const CallsControl = () => <div className="calls-control"><button type="button" className="conv-ring-btn" /></div>;
  export const CallBar = () => null, AppUpdateSettings = () => null;
  export const ClientMemoryPanel = () => null, LiveWaveform = () => null;
`;

esbuild.build({
  stdin: { contents: entry, resolveDir: path.resolve(__dirname, "../.."), loader: "tsx" },
  bundle: true, platform: "browser", write: false, jsx: "automatic", minify: true,
  plugins: [{
    name: "local-workspace",
    setup(build) {
      const filter = /^(next\/link|.*\/(CeceCall|AppUpdateSettings|ClientMemoryPanel|speechEngine|onDeviceSpeech|calls\/client|live-waveform))$/;
      build.onResolve({ filter }, args => process.env.TEST_REAL_SPEECH && /\/(speechEngine|onDeviceSpeech)$/.test(args.path) ? undefined : ({ path: "stubs", namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
        contents: stubs, loader: "tsx", resolveDir: path.resolve(__dirname, "../.."),
      }));
    },
  }],
}).then(({ outputFiles }) => process.stdout.write(outputFiles[0].contents)).catch(() => { process.exitCode = 1; });
