// One dedicated worker per document. The build prepends the WASM and Turkish model.
let engine;
async function initialize() {
    const core=await TesseractCore({print:()=>{},printErr:()=>{}});
    const gzip=Uint8Array.from(atob(language),c=>c.charCodeAt(0));
    const stream=new Blob([gzip]).stream().pipeThrough(new DecompressionStream('gzip'));
    core.FS.writeFile('tur.traineddata',new Uint8Array(await new Response(stream).arrayBuffer()));
    const api=new core.TessBaseAPI();
    if (api.Init(null,'tur',1)!==0) throw Error();
    api.SetVariable('tessedit_pageseg_mode','6');
    return {core,api};
}
self.onmessage=async ({data})=>{
    try {
        const {core,api}=await (engine??=initialize());
        core.FS.writeFile('/input',new Uint8Array(data));
        if (api.SetImageFile(1,0)===1) throw Error();
        api.SetSourceResolution(220);
        const text=api.GetUTF8Text();
        api.Clear();
        core.FS.unlink('/input');
        self.postMessage({text});
    } catch {
        self.postMessage({error:true});
    }
};
