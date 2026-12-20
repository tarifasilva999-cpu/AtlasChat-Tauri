package ai.atlas.chat.mobile;

import android.content.*;
import android.content.pm.*;
import android.database.*;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.Settings;
import java.io.*;
import java.net.*;
import java.util.Arrays;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.*;

public class Installer extends ContentProvider {
    static final Uri URI = Uri.parse("content://ai.atlas.chat.mobile.apk/update.apk");
    static final String MIME = "application/vnd.android.package-archive";
    static final String REPO = "tarifasilva999-cpu/AtlasChat-Tauri";
    static final Pattern APK_NAME = Pattern.compile("(?:Luminosity|AtlasChat)-([0-9]{1,3}\\.[0-9]{1,3}\\.[0-9]{1,3})\\.apk");
    volatile JSONObject available;
    File apk(Context context) { return new File(context.getCacheDir(),"update.apk"); }
    public boolean onCreate() { return true; }
    public String getType(Uri uri) { return MIME; }
    public Cursor query(Uri uri,String[] columns,String where,String[] args,String sort) {
        MatrixCursor rows=new MatrixCursor(new String[]{"_display_name","_size"});
        rows.addRow(new Object[]{"Luminosity.apk",apk(getContext()).length()});
        return rows;
    }
    public Uri insert(Uri uri,ContentValues values) { throw new UnsupportedOperationException(); }
    public int update(Uri uri,ContentValues values,String where,String[] args) { throw new UnsupportedOperationException(); }
    public int delete(Uri uri,String where,String[] args) { throw new UnsupportedOperationException(); }
    public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        if (!uri.equals(URI) || !mode.equals("r")) throw new FileNotFoundException();
        return ParcelFileDescriptor.open(apk(getContext()),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    String check(Main app) throws Exception {
        int current=app.getPackageManager().getPackageInfo(app.getPackageName(),0).versionCode;
        JSONArray releases=new JSONArray(Engine.read(Engine.open("https://api.github.com/repos/"+REPO+"/releases?per_page=30").getInputStream()));
        String best=null;
        for(int i=0;i<releases.length();i++) {
            JSONObject release=releases.getJSONObject(i);
            if(release.optBoolean("draft") || release.optBoolean("prerelease")) continue;
            JSONArray assets=release.getJSONArray("assets");
            for(int j=0;j<assets.length();j++) {
                JSONObject asset=assets.getJSONObject(j);
                String name=asset.getString("name");
                Matcher match=APK_NAME.matcher(name);
                if(!match.matches()) continue;
                String version=match.group(1);
                String[] parts=version.split("\\.");
                int code=Integer.parseInt(parts[0])*1000000+Integer.parseInt(parts[1])*1000+Integer.parseInt(parts[2]);
                if(code<=current) continue;
                current=code;
                best=version;
                available=asset;
            }
        }
        return best;
    }
    boolean install(Main app) throws Exception {
        JSONObject asset=available;
        String url=asset.getString("browser_download_url");
        if(!url.startsWith("https://github.com/"+REPO+"/releases/download/")) throw new IOException("Invalid update URL");
        File file=apk(app);
        try(InputStream in=Engine.open(url).getInputStream(); FileOutputStream out=new FileOutputStream(file)) {
            byte[] buffer=new byte[65536];
            int n;
            while((n=in.read(buffer))!=-1) out.write(buffer,0,n);
        }
        if(file.length()!=asset.getLong("size") || !("sha256:"+Engine.digest(file)).equals(asset.getString("digest"))) throw new IOException("Invalid download");
        PackageManager pm=app.getPackageManager();
        PackageInfo next=pm.getPackageArchiveInfo(file.getPath(),PackageManager.GET_SIGNING_CERTIFICATES);
        PackageInfo here=pm.getPackageInfo(app.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
        if(next==null || !here.packageName.equals(next.packageName) || next.getLongVersionCode()<=here.getLongVersionCode()
            || !Arrays.equals(next.signingInfo.getApkContentsSigners(),here.signingInfo.getApkContentsSigners())) throw new IOException("Invalid update signature");
        app.runOnUiThread(() -> {
            if(pm.canRequestPackageInstalls()) prompt(app);
            else app.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+app.getPackageName())),3);
        });
        return true;
    }
    void prompt(Main app) {
        app.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(URI,MIME).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
}
