'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function fixture(settings = {}) {
  const calls = [];
  const window = {atlasDesktop:{research:async ({query,scope})=>{
    if(scope==='places')return {elements:[{type:'node',id:23,tags:{opening_hours:'24/7',website:'javascript:alert(1)'}}]};
    calls.push(query);return [];
  }}};
  const context = vm.createContext({window,crypto:require('node:crypto'),URL,URLSearchParams,AbortController,clearTimeout,setTimeout,
    localStorage:{getItem:key=>settings[key]??null},tzlookup:()=> 'UTC',
    navigator:{geolocation:{getCurrentPosition(ok){calls.push('location');ok({coords:{latitude:45.898876,longitude:6.127948}});}}},
    async fetch(url) {
      calls.push(new URL(url));
      return Response.json({features:[{geometry:{coordinates:[6.129,45.899]},properties:{
        name:'Museum',osm_type:'N',osm_id:23,osm_value:'museum',metadata:{phone:'555-555-0199',rating:4.2}
      }}]});
    }
  });
  for(const file of ['atlas-places.js','atlas-web-search.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context);
  const search=window.AtlasWebSearch;
  return {calls,search,places:window.AtlasPlaces,request:(content,prior)=>search.requestFor({content},undefined,prior)};
}
test('place intent keeps business names, explicit areas and radius constraints',()=>{
  const {request}=fixture();
  assert.equal(request("Where can I find BJ's Restaurant & Brewhouse in Torrance?").places.subject,"BJ's Restaurant & Brewhouse");
  assert.equal(request('Any museums in Annecy? I’ll take walking distance first.').places.radius,2);
  assert.equal(request('Find a grocery store within 2 miles of me').places.device,true);
  assert.equal(request('I want to find the closest coffee shop to me').places.subject,'coffee shop');
  assert.equal(request('weather near me').places,undefined);
  for(const text of ['talk to me','write a poem about today’s news','latest news without using the web','don’t search for restaurants near me','explain bubble sort'])assert.equal(request(text),null);
});
test('named place avoids device location, matches pin guidance, and is reused for follow-up',async()=>{
  const {request,calls,search}=fixture();
  const result=await search.lookup(request('museums in Annecy'),'test');
  assert.equal(calls[0].searchParams.get('q'),'Annecy');
  assert.equal(calls[1].searchParams.get('osm_tag'),'tourism:museum');
  assert.equal(result.map.items[0].website,'');
  assert.match(search.guidance(result),/Open 24 hours/);
  assert.equal(request('Only ones open now',result).places.area,'Annecy');
  assert.ok(!calls.includes('location'));
});
test('nearby uses a rounded device location, saved data omits the origin',async()=>{
  const {request,calls,search}=fixture();
  const result=await search.lookup(request('coffee near me'),'test');
  assert.equal(calls[0],'location');
  assert.equal(calls[1].searchParams.get('lat'),'45.899');
  assert.equal(calls[1].searchParams.get('lon'),'6.128');
  assert.doesNotMatch(JSON.stringify(result),/6\.128|45\.898876/);
});
test('Mapbox uses the public token only with Mapbox and keeps result data temporary',async()=>{
  const {request,calls,search}=fixture({'atlas.maps.provider':'mapbox','atlas.maps.token':'pk.testfixture','atlas.maps.area':'Annecy'});
  const result=await search.lookup(request('museums near me'),'test');
  assert.equal(result.map.items[0].rating,4.2);
  assert.ok(calls.every(url=>url.hostname==='api.mapbox.com'&&url.searchParams.get('access_token')==='pk.testfixture'));
  assert.doesNotMatch(JSON.stringify(result),/pk\.|Museum|555-0199|45\.899/);
  assert.doesNotMatch(search.guidance(result),/pk\./);
});
test('ambiguous searches honor a local decision without accepting generated web queries',async()=>{
  const {request,search,calls}=fixture();
  const runtime=action=>({engine:{chat:{completions:{async create(){return {choices:[{message:{content:JSON.stringify({action,subject:'different'})}}]};}}}}});
  const q=request('What changed with Android?');
  assert.equal(await search.lookup(q,'a',runtime('chat')),null);
  await search.lookup(q,'b',runtime('web'));
  assert.deepEqual(calls,[q.query]);
});
