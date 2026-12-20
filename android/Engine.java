package ai.atlas.chat.mobile;

import android.app.ActivityManager;
import android.net.Uri;
import org.json.*;
import java.io.*;
import java.net.*;
import java.security.*;
import java.util.*;


class Engine {
    final Main app;
    volatile Process process;
    volatile HttpURLConnection current;
    volatile boolean stopped, destroyed;
    volatile JSONObject active;
    volatile JSONObject ready, last;
    String endpoint, secret;

    Engine(Main app) { this.app = app; }
    static String read(InputStream stream) throws IOException {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream,"UTF-8"))) {
            StringBuilder output = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) output.append(line).append('\n');
            return output.toString();
        }
    }
    static HttpURLConnection open(String address) throws IOException {
        HttpURLConnection c = (HttpURLConnection)new URL(address).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(360000);
        c.setRequestProperty("User-Agent","AtlasChat-Android");
        return c;
    }
    static String digest(File file) throws Exception {
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (InputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[262144];
            int n;
            while ((n = input.read(buffer)) != -1) hash.update(buffer,0,n);
        }
        StringBuilder out = new StringBuilder();
        for (byte b : hash.digest()) out.append(String.format("%02x",b & 255));
        return out.toString();
    }
    static String search(JSONObject request) throws Exception {
        String query = request.getString("query").trim();
        if ("places".equals(request.optString("scope"))) {
            if (!query.matches("(?:(?:node|way|relation)\\(id:\\d{1,16}(?:,\\d{1,16}){0,7}\\);){1,3}"))
                throw new IOException("Invalid place identifiers");
            String data = "[out:json][timeout:5];(" + query + ");out tags;";
            HttpURLConnection tags = open("https://overpass.private.coffee/api/interpreter?data=" + Uri.encode(data));
            tags.setInstanceFollowRedirects(false);
            tags.setConnectTimeout(3500);
            tags.setReadTimeout(4500);
            tags.setRequestProperty("User-Agent", "AtlasChat-Android/3.3 (https://github.com/tarifasilva999-cpu/AtlasChat-Tauri)");
            try { return read(tags.getInputStream()); }
            finally { tags.disconnect(); }
        }
        if (query.length() > 450) query = query.substring(0,450);
        HttpURLConnection connection = open("https://html.duckduckgo.com/html/?q=" + Uri.encode(query));
        connection.setReadTimeout(15000);
        try { return read(connection.getInputStream()); }
        finally { connection.disconnect(); }
    }
    void event(String type, JSONObject info) throws Exception {
        info.put("type",type).put("runtimeId",active.optString("runtimeId","primary")).put("id",active.optString("id"));
        app.send(new JSONObject().put("event",info));
    }
    void phase(String name, String detail, long loaded, long total) throws Exception {
        event("phase",new JSONObject().put("phase",name).put("detail",detail).put("loadId",active.optString("id"))
            .put("loaded",loaded).put("total",total));
    }
    void check() throws IOException {
        if (destroyed || stopped || Thread.currentThread().isInterrupted()) throw new InterruptedIOException("Stopped");
    }
    File model(JSONObject config) throws Exception {
        JSONObject spec = config.getJSONArray("files").getJSONObject(0);
        String name = spec.getString("name");
        long size = spec.getLong("size");
        File file = new File(app.getFilesDir(),spec.getString("sha256")+".gguf");
        if (file.length() == size) return file;
        File part = new File(file+".part");
        if (part.length() < size) {
            if (app.getFilesDir().getUsableSpace() < size-part.length()+100000000L) throw new IOException("Free more space for "+name);
            current = open("https://huggingface.co/"+config.getString("repo")+"/resolve/"+config.getString("revision")+"/"+name);
            phase("downloading-model","Downloading "+config.getString("label"),part.length(),size);
            if (part.length()>0) current.setRequestProperty("Range","bytes="+part.length()+"-");
            boolean append = current.getResponseCode()==206;
            long loaded = append ? part.length() : 0, lastTick = 0;
            try (InputStream input = current.getInputStream(); FileOutputStream output = new FileOutputStream(part,append)) {
                byte[] buffer = new byte[131072];
                int n;
                while ((n=input.read(buffer))!=-1) {
                    check();
                    loaded+=n;
                    if(loaded>size) throw new IOException("Unexpected model size");
                    output.write(buffer,0,n);
                    if (System.currentTimeMillis()-lastTick>300) {
                        phase("downloading-model","Downloading "+config.getString("label"),loaded,size);
                        lastTick=System.currentTimeMillis();
                    }
                }
            }
        }
        if (part.length()<size) throw new IOException("Download interrupted. Retry to resume.");
        phase("verifying","Checking model",size,size);
        if (!digest(part).equals(spec.getString("sha256"))) {
            part.delete();
            throw new IOException("Model verification failed. Please retry.");
        }
        if (!part.renameTo(file)) throw new IOException("Could not save model");
        return file;
    }
    HttpURLConnection local(String path, JSONObject body) throws Exception {
        check();
        HttpURLConnection c = open(endpoint+path);
        current = c;
        c.setRequestProperty("Authorization","Bearer "+secret);
        if (body!=null) {
            c.setRequestProperty("Content-Type","application/json");
            c.setDoOutput(true);
            try (OutputStream out = c.getOutputStream()) { out.write(body.toString().getBytes("UTF-8")); }
        }
        return c;
    }
    JSONObject load(JSONObject request) throws Exception {
        String choice = request.getString("choice");
        int ctx = request.optInt("contextWindow",8192);
        if (request.optString("runtimeId").startsWith("secondary") && ready!=null) {
            throw new IOException("Finish the current chat before starting another model on this device.");
        }
        if (ready!=null && process.isAlive() && ready.getString("choice").equals(choice) && ready.getInt("contextWindow")==ctx) return ready;
        shutdown();
        JSONObject config = new JSONObject(read(app.getAssets().open("models.json"))).getJSONObject(choice);
        File weights = model(config);
        check();
        phase("loading","Opening "+config.getString("label"),0,0);
        int port;
        try(ServerSocket socket=new ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))) { port=socket.getLocalPort(); }
        endpoint="http://127.0.0.1:"+port;
        secret=UUID.randomUUID().toString();
        File log = new File(app.getCacheDir(),"engine.log");
        ProcessBuilder builder = new ProcessBuilder(app.getApplicationInfo().nativeLibraryDir+"/libatlas.so",
            "--model",weights.getAbsolutePath(),"--host","127.0.0.1","--port",String.valueOf(port),
            "--ctx-size",String.valueOf(ctx),"--parallel","1","--threads","4","--batch-size","256","--ubatch-size","128",
            "--jinja","--no-webui","--no-context-shift","--api-key",secret,"--log-disable");
        builder.directory(app.getCacheDir()).redirectErrorStream(true).redirectOutput(log);
        process=builder.start();
        for (int i=0;i<480;i++) {
            check();
            if (!process.isAlive()) throw new IOException("Model stopped during startup. Try Echo 3 or a smaller context.");
            try {
                HttpURLConnection health = local("/health",null);
                health.setReadTimeout(1500);
                if (health.getResponseCode()==200) {
                    health.disconnect();
                    ready=new JSONObject().put("backend","Android CPU").put("choice",choice).put("contextWindow",ctx)
                        .put("tier",config.getString("tier")).put("modelId",choice).put("label",config.getString("label"))
                        .put("lease",UUID.randomUUID().toString());
                    return ready;
                }
                health.disconnect();
            } catch(IOException ignored) {}
            Thread.sleep(250);
        }
        throw new IOException("Model startup timed out");
    }
    JSONObject post(String path, JSONObject data) throws Exception {
        return new JSONObject(read(local(path,data).getInputStream()));
    }
    JSONObject complete(JSONObject request, boolean planning) throws Exception {
        if (ready==null || !process.isAlive() || !ready.getString("lease").equals(request.optString("lease"))) throw new IOException("Reload the model");
        int context=ready.getInt("contextWindow");
        int requested=request.optInt("max_tokens",2048);
        JSONArray messages=request.getJSONArray("messages");
        boolean continuation=request.optBoolean("continuation");
        boolean thinking=!continuation && !request.optBoolean("direct") && !request.optString("kind").matches("summary|title|verify");
        JSONObject body=new JSONObject().put("messages",messages).put("chat_template_kwargs",new JSONObject().put("enable_thinking",thinking));
        if (continuation) body.put("continue_final_message","content").put("add_generation_prompt",false);
        int start=1, room;
        while (true) {
            String prompt=post("/apply-template",body).getString("prompt");
            int count=post("/tokenize",new JSONObject().put("content",prompt).put("add_special",true).put("parse_special",true)).getJSONArray("tokens").length();
            room=context-count-8;
            if (room>=requested || start>=request.optInt("keepFrom",1)) break;
            int next=start+1;
            while(next<messages.length() && !messages.getJSONObject(next).optString("role").equals("user")) next++;
            if(next>=messages.length() || next>request.optInt("keepFrom",1)) break;
            start=next;
            JSONArray shorter=new JSONArray().put(messages.get(0));
            for(int i=start;i<messages.length();i++) shorter.put(messages.get(i));
            body.put("messages",shorter);
        }
        if (room<Math.min(128,requested)) return new JSONObject().put("ok",false).put("code","CONTEXT_LIMIT").put("message","Shorten the request or choose a larger context.");
        if (planning) return new JSONObject().put("ok",true).put("historyStart",start).put("maxTokens",Math.min(room,requested)).put("contextWindow",context);
        int max=request.optBoolean("useContextRoom") ? room : Math.min(room,requested);
        body.put("stream",true).put("max_tokens",max).put("temperature",request.optDouble("temperature",.25)).put("model","local");
        if ("search-route".equals(request.optString("kind"))) body.put("response_format",new JSONObject().put("type","json_object"));
        if(thinking) {
            int budget = Math.min(requested,max)/3;
            if (request.optString("kind").equals("chat")) budget = Math.min(budget, 384);
            body.put("reasoning_budget_tokens",budget);
        }
        StringBuilder text=new StringBuilder();
        String reason=null;
        long ping=0;
        try (BufferedReader reader=new BufferedReader(new InputStreamReader(local("/v1/chat/completions",body).getInputStream(),"UTF-8"))) {
            String line;
            while ((line=reader.readLine())!=null) {
                check();
                if (line.equals("data: [DONE]")) break;
                if (!line.startsWith("data: ")) continue;
                JSONObject chunk=new JSONObject(line.substring(6));
                JSONObject choice=chunk.getJSONArray("choices").getJSONObject(0);
                if(!choice.isNull("finish_reason")) reason=choice.getString("finish_reason");
                JSONObject delta=choice.optJSONObject("delta");
                if(delta==null) continue;
                if(!delta.isNull("content")) {
                    text.append(delta.getString("content"));
                    event("chunk",new JSONObject().put("chunk",chunk));
                } else if(System.currentTimeMillis()-ping>1000) {
                    event("reasoning-activity",new JSONObject());
                    ping=System.currentTimeMillis();
                }
            }
        }
        last=new JSONObject().put("finishReason",reason).put("maxTokens",max).put("contextWindow",context);
        return new JSONObject().put("ok",true).put("text",text.toString()).put("finishReason",reason);
    }
    void cancel(JSONObject value) {
        JSONObject job=active;
        if(job==null || value!=null && value.has("id") && !value.optString("id").equals(job.optString("id"))) return;
        stopped=true;
        HttpURLConnection connection=current;
        if(connection!=null) app.io.execute(connection::disconnect);
    }
    void shutdown() {
        if(process!=null) process.destroyForcibly();
        ready=null;
    }
    void close() {
        destroyed=true;
        cancel(null);
        shutdown();
    }
    JSONObject info() throws Exception {
        ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
        app.getSystemService(ActivityManager.class).getMemoryInfo(memory);
        int gb = (int)Math.min(64,memory.totalMem >> 30);
        JSONObject limits = new JSONArray(read(app.getAssets().open("limits.json"))).getJSONObject(gb);
        return new JSONObject().put("totalMemory",memory.totalMem).put("freeMemory",memory.availMem)
            .put("ready",ready).put("lastReply",last).put("contextLimits",limits);
    }
    Object run(String method, JSONObject value) throws Exception {
        stopped=false;
        active=value;
        if (method.equals("inferenceLoad") || method.equals("inferenceComplete")) app.keepAwake(true);
        try {
            check();
            switch(method) {
                case "inferenceLoad": return load(value);
                case "inferenceUnload":
                    if (ready!=null && (!value.has("lease") || ready.getString("lease").equals(value.optString("lease")))) shutdown();
                    return true;
                case "inferenceContext": return complete(value,true);
                case "inferenceComplete": return complete(value,false);
                default: throw new IOException("Unsupported operation");
            }
        } catch(Exception e) {
            if(method.equals("inferenceLoad")) shutdown();
            if(stopped && method.equals("inferenceComplete")) return new JSONObject().put("ok",true).put("stopped",true);
            throw e;
        } finally { active=null; current=null; app.keepAwake(false); }
    }
}
