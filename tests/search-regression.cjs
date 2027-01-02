'use strict';
// Run with Node.js: node --test tests/search-regression.cjs
// Tests actual search helpers from index.html, using synthetic data only.
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const html = readFileSync(process.env.PETPRICE_HTML || path.join(__dirname, '../index.html'), 'utf8');
function section(start, end) {
 const a=html.indexOf(start), b=html.indexOf(end,a);
 assert.ok(a>=0&&b>a, 'Missing search code: '+start);
 return html.slice(a,b);
}
const source=[
 section('const POSTAL_CENTERS=','const PAGE_SIZE='),
 section('function norm(','let species='),
 section('function treatmentCategory(','function makeAnimalTiles('),
 section('function priceMatches()','function syncSelection()'),
 section('function hasCoordinates(','async function geocodeOne('),
 section('function businessIdentity(','function contactBusinessCard('),
 section('async function doSearch()',"$('gpsBtn').addEventListener"),
 section('function mapRadiusNotice(','function openMap(')
].join('\n');
function fixture(){
 const cells={place:{value:'Ishøj',focus(){}},radiusSelect:{value:'25'},sortSelect:{value:'asc'},treatmentSelect:{value:'clip'},categorySelect:{value:''}};
 const businesses=[
 ['ish','2635','Ishøj','Kat'],['local','2600','Glostrup','Kat'],['kor','4220','Korsør','Kat'],
 ['nyb','5800','Nyborg','Kat'],['ran','8940','Randers SV','Kat'],['ros','4000','Roskilde','Kat'],
 ['born','3700','Rønne','Kat'],['dog','2635','Ishøj','Hund']
 ].map(([id,postal_code,city,animal])=>({id,postal_code,city,name:id,category:animal==='Kat'?'Kattefrisør':'Hundefrisør',species:[animal]}));
 const price=(id,amount=100)=>({id,business_id:id,species_id:'cat',treatment_id:'clip',amount,source_url:'https://example.com/prices',currency:'DKK',price_type:'fixed',checked_at:'2027-01-01',treatment:{name:'Katteklip',species_id:'cat'}});
 const c={URL,console,$:id=>cells[id],selectedSpecies:'cat',userLocation:null,gpsActive:false,hasSearched:false,dataLoading:false,page:0,contactLimit:0,CONTACT_BATCH:6,businesses,businessIndex:new Map(businesses.map(b=>[b.id,b])),species:[{id:'cat',name:'Kat'}],treatments:[{id:'clip',name:'Katteklip',species_id:'cat'}],prices:[],status:'',render(){},scrollResults(){},setNav(){},setStatus(s){c.status=s},clearLocation(){c.userLocation=null;c.gpsActive=false}};
 vm.createContext(c);vm.runInContext(source,c);
 const ids=rows=>Array.from(rows, r=>r.id);
 return {c,cells,price,ids};
}
test('postcode and city lookups for Danish regions',()=>{
 const {c}=fixture();
 for(const [query,area] of [['Ishøj','zealand'],['2635','zealand'],['København','zealand'],['Slagelse','zealand'],['Ringsted','zealand'],['Roskilde','zealand'],['Odense','funen'],['Aarhus','jutland'],['Århus','jutland'],['Rønne','bornholm'],['3700 Rønne','bornholm']]){
  c.userLocation=c.getPlaceCenter(query);assert.ok(c.userLocation,query);assert.equal(c.getSearchArea(),area,query);
 }
 assert.equal(c.getPlaceCenter('0000'),null);assert.equal(c.getPlaceCenter('2635 Aarhus'),null);
});
test('local Ishøj search never falls back to Randers, including map contacts',async()=>{
 const {c,cells,price,ids}=fixture();
 c.prices=[price('ran',10)];await c.doSearch();
 assert.equal(c.hasSearched,true);assert.equal(cells.radiusSelect.value,'25');assert.equal(c.priceSearch().rows.length,0);
 const contacts=ids(c.contactSearch(c.priceSearch()).rows);
 assert.ok(contacts.includes('ish')&&contacts.includes('local'));assert.ok(!contacts.includes('ran')&&!contacts.includes('dog'));
 const entries=c.mapSearchEntries();assert.ok(entries.length>0);assert.ok(entries.every(e=>e.contact&&e.business.id!=='ran'));
 cells.radiusSelect.value='all';assert.deepEqual(ids(c.priceSearch().rows),['ran']);
});
test('Korsør excludes Nyborg even when within 25 km in a straight line',async()=>{
 const {c,cells,price,ids}=fixture();cells.place.value='Korsør';c.prices=[price('nyb',5),price('kor',20),price('ros',30)];await c.doSearch();
 assert.ok(c.distanceForBusiness(c.businessIndex.get('nyb'))<25);
 assert.deepEqual(ids(c.priceSearch().rows),['kor']);
 c.prices=[price('nyb',5),price('ros',30)];assert.deepEqual(ids(c.priceSearch().rows),['ros']);
 assert.ok(!c.mapSearchEntries().some(e=>e.business.id==='nyb'));
});
test('invalid input clears prior results; explicit national search remains possible',async()=>{
 const {c,cells,price,ids}=fixture();c.prices=[price('ran')];await c.doSearch();cells.place.value='ukendt by';await c.doSearch();
 assert.equal(c.hasSearched,false);assert.equal(c.userLocation,null);
 cells.place.value='';cells.radiusSelect.value='all';await c.doSearch();assert.equal(c.hasSearched,true);assert.deepEqual(ids(c.priceSearch().rows),['ran']);
});
test('verified URLs, duplicate removal and price/distance sorting',async()=>{
 const {c,cells,price,ids}=fixture();c.prices=[price('ish',150),price('local',100),{...price('local',100),id:'copy',checked_at:'2026-01-01'},{...price('ish',1),id:'bad',source_url:'javascript:alert(1)'}];await c.doSearch();
 assert.deepEqual(ids(c.priceSearch().rows),['local','ish']);cells.sortSelect.value='distance';assert.deepEqual(ids(c.priceSearch().rows),['ish','local']);cells.sortSelect.value='desc';assert.deepEqual(ids(c.priceSearch().rows),['ish','local']);
});
test('Danish letters in treatment names belong to their correct category',()=>{
 const {c}=fixture();
 for(const [name,category] of [['Halthedsundersøgelse','Undersøgelse'],['Røntgen standardoptagelse','Undersøgelse'],['Blodprøve','Undersøgelse'],['Kattebørstning','Pels og pleje'],['Ørerens','Pels og pleje'],['Bad og føn','Pels og pleje'],['Tandrensning inkl. røntgen','Tænder'],['Sundhedsundersøgelse og vaccination','Vaccination'],['Kastration','Operation']])assert.equal(c.treatmentCategory(name),category,name);
});

test('price rows with incompatible or unknown treatment species are never shown',async()=>{
 const {c,price,ids}=fixture();
 const valid=price('ish',150);
 const mismatch={...price('local',1),id:'incorrect',treatment:{name:'Katteklip',species_id:'dog'}};
 const unknown={...price('local',2),id:'unknown',treatment_id:'missing',treatment:{name:'Ukendt'}};
 const fallback={...price('local',120),id:'valid-fallback',treatment:{name:'Katteklip'}};
 c.prices=[valid,mismatch,unknown,fallback];await c.doSearch();
 assert.deepEqual(ids(c.priceSearch().rows),['valid-fallback','ish']);
 assert.deepEqual(ids(c.dedupePriceRows(c.prices)),['ish','valid-fallback']);
 assert.ok(!c.mapSearchEntries().some(e=>e.business.id==='ran'));
});

test('Bornholm is a searchable island alias and never includes other regions',async()=>{
 const {c,cells,price,ids}=fixture();cells.place.value='Bornholm';c.prices=[price('born',150),price('ran',1),price('ish',2),price('nyb',3)];await c.doSearch();
 assert.equal(c.hasSearched,true);assert.equal(c.getSearchArea(),'bornholm');assert.match(c.status,/Aakirkeby/);
 assert.deepEqual(ids(c.priceSearch().rows),['born']);assert.ok(c.mapSearchEntries().every(e=>e.business.id==='born'));
 assert.equal(c.getPlaceCenter('Bornholm').kind,'region');
});


test('expanded map results report the effective price and contact radius',()=>{
 const {c}=fixture(); c.userLocation=c.getPlaceCenter('Ishøj');
 assert.equal(c.mapRadiusNotice({rows:[{}],requested:'25',effective:'50'},{rows:[{}],radius:'100'}),'Priser: udvidet til 50 km · Kontaktforslag: udvidet til 100 km');
 assert.equal(c.mapRadiusNotice({rows:[{}],requested:'25',effective:'25'},{rows:[{}],radius:'25'}),'');
 assert.equal(c.mapRadiusNotice({rows:[],requested:'25',effective:'25'},{rows:[{}],radius:'area'}),'Kontaktforslag: udvidet til Sjælland og nærliggende øer');
});

test('partial metadata failure remains visible after startup', async()=>{
 const status=[],warning=[],fields={searchBtn:{disabled:false},gpsBtn:{disabled:false},dataWarning:{hidden:true,textContent:''}};
 const c={console:{error(){}},FALLBACK_SPECIES:[{id:'cat',name:'Kat'}],species:[],treatments:[],prices:[],businesses:[],reviews:[],businessIndex:new Map(),dataLoading:true,viewMode:'all',$:id=>fields[id],setStatus:(m,e)=>status.push([m,e]),setDataWarning:m=>warning.push(m),makeAnimalTiles(){},updateTreatments(){},renderCategoryTreatments(){},render(){},priceHasMatchingSpecies:()=>true,api:async()=>{throw Error('offline')},apiAll:async p=>{if(p.startsWith('treatments?'))throw Error('offline');return []}};
 vm.createContext(c);vm.runInContext(section('async function init(){','// Start dataindlæsning'),c);
 await c.init();
 assert.ok(warning.some(m=>m.includes('dyrearter')&&m.includes('behandlinger')),'Missing persistent warning for incomplete metadata');
 assert.equal(c.dataLoading,false);assert.equal(fields.searchBtn.disabled,false);
});


test('search does not present empty prices while data is loading',async()=>{
 const {c}=fixture(); c.dataLoading=true; await c.doSearch(); assert.equal(c.hasSearched,false);assert.match(c.status,/Henter aktuelle prisoplysninger/);
 c.dataLoading=false;await c.doSearch();assert.equal(c.hasSearched,true);
});

test('independent startup requests begin before metadata resolves',async()=>{
 const calls=[],fields={searchBtn:{disabled:true},gpsBtn:{disabled:true}};let resolveSpecies;
 const c={console:{error(){}},FALLBACK_SPECIES:[],species:[],treatments:[],prices:[],businesses:[],reviews:[],businessIndex:new Map(),dataLoading:true,viewMode:'all',$:id=>fields[id],setStatus(){},setDataWarning(){},makeAnimalTiles(){},updateTreatments(){},renderCategoryTreatments(){},render(){},priceHasMatchingSpecies:()=>true,api:p=>{calls.push(p);return new Promise(r=>{resolveSpecies=r})},apiAll:async p=>{calls.push(p);return p.startsWith('treatments?')?[{id:'one'}]:[]}};
 vm.createContext(c);vm.runInContext(section('async function init(){','// Start dataindlæsning'),c);const pending=c.init();
 assert.equal(calls.length,5);assert.equal(c.dataLoading,true);assert.equal(fields.searchBtn.disabled,true);
 resolveSpecies([{id:'cat',name:'Kat'}]);await pending;assert.equal(c.dataLoading,false);assert.equal(fields.searchBtn.disabled,false);
});

test('priority cities and postcodes resolve to the correct landsdel',()=>{
 const {c}=fixture();
 for(const [query,area] of [['Aalborg','jutland'],['Ålborg','jutland'],['9000','jutland'],['Aarhus','jutland'],['8000','jutland'],['Hillerød','zealand'],['3400','zealand'],['Helsingør','zealand'],['3000','zealand'],['Glostrup','zealand'],['2600','zealand'],['Ballerup','zealand'],['2750','zealand'],['Hvidovre','zealand'],['2650','zealand'],['Kongens Lyngby','zealand'],['2800','zealand']]){
  c.userLocation=c.getPlaceCenter(query);assert.ok(c.userLocation,query);assert.equal(c.getSearchArea(),area,query);
 }
});

test('turning off GPS never silently changes local results to nationwide',()=>{
 const {c,cells}=fixture(); c.userLocation=c.getPlaceCenter('Ishøj');c.gpsActive=true;c.hasSearched=true;cells.place.value='';
 c.stopGpsSearch();assert.equal(c.hasSearched,false);assert.equal(c.userLocation,null);assert.match(c.status,/Indtast by/);
 cells.radiusSelect.value='all';c.gpsActive=true;c.hasSearched=true;c.stopGpsSearch();assert.equal(c.hasSearched,true);assert.match(c.status,/hele Danmark/);
});
test('switching from nationwide to local without origin requires location',async()=>{
 const {c,cells}=fixture();cells.place.value='';cells.radiusSelect.value='all';await c.doSearch();
 cells.radiusSelect.value='25';c.changeSearchRadius();assert.equal(c.hasSearched,false);assert.match(c.status,/Indtast by/);
});
test('radius changes refresh local and national status with an active origin',async()=>{
 const {c,cells}=fixture();await c.doSearch();cells.radiusSelect.value='all';c.changeSearchRadius();
 assert.match(c.status,/hele Danmark/);cells.radiusSelect.value='25';c.changeSearchRadius();assert.match(c.status,/samme landsdel/);
});

test('short suburb name suggests full postal town names without guessing the region',()=>{
 const {c,cells}=fixture();const options=[];
 cells.place.value='Lyngby';cells.placeSuggestions={replaceChildren(){options.length=0},append(o){options.push(o.value)}};
 c.document={createElement(){return {}}};c.updatePlaceSuggestions();
 assert.ok(options.includes('Kongens Lyngby'));assert.equal(c.getPlaceCenter('Lyngby'),null);
});

test('treatment menu groups identical names across species without losing prices',()=>{
 const {c,cells,price,ids}=fixture();
 c.species.push({id:'dog',name:'Hund'},{id:'horse',name:'Hest'},{id:'rabbit',name:'Kanin'});
 c.treatments=[
  {id:'cat-v',name:'Vaccination',species_id:'cat'},
  {id:'dog-v',name:'Vaccination',species_id:'dog'},
  {id:'dog-v-name',name:'Vaccination hund',species_id:'dog'},
  {id:'horse-v',name:'Vaccination',species_id:'horse'},
  {id:'rabbit-v',name:'Vaccination',species_id:'rabbit'},
  {id:'cat-v-name',name:'Vaccination kat',species_id:'cat'},
  {id:'dog-rabies',name:'Rabiesvaccination',species_id:'dog'},
  {id:'dog-v-pack',name:'Vaccination inkl. vaccine',species_id:'dog'},
  {id:'cat-c',name:'Kastration',species_id:'cat'},
  {id:'dog-c',name:'Kastration',species_id:'dog'},
  {id:'cat-e',name:'Aflivning',species_id:'cat'},
  {id:'dog-e',name:'Aflivning',species_id:'dog'},
  {id:'cat-cons',name:'Konsultation',species_id:'cat'},
  {id:'dog-cons',name:'Konsultation',species_id:'dog'},
  {id:'dog-acute',name:'Akut konsultation',species_id:'dog'}
 ];
 c.selectedSpecies='';cells.place.value='';cells.radiusSelect.value='all';
 const names=category=>Array.from(c.treatmentOptions(category),t=>t.name);
 assert.deepEqual(names('Vaccination'),['Rabiesvaccination','Vaccination','Vaccination inkl. vaccine']);
 assert.deepEqual(names('Operation'),['Kastration']);
 assert.deepEqual(names('Andet'),['Aflivning']);
 assert.deepEqual(names('Undersøgelse'),['Akut konsultation','Konsultation']);
 const selected=c.treatmentOptions('Vaccination').find(t=>t.name==='Vaccination');
 cells.treatmentSelect.value=selected.id;cells.categorySelect.value='Vaccination';
 c.prices=c.treatments.map((t,i)=>({...price('ish',200+i),id:t.id,treatment_id:t.id,species_id:t.species_id,treatment:{name:t.name,species_id:t.species_id}}));
 assert.deepEqual(ids(c.priceMatches()).sort(),['cat-v','cat-v-name','dog-v','dog-v-name','horse-v','rabbit-v']);
 c.selectedSpecies='dog';
 assert.deepEqual(names('Vaccination'),['Rabiesvaccination','Vaccination','Vaccination inkl. vaccine']);
 cells.treatmentSelect.value=c.treatmentOptions('Vaccination').find(t=>t.name==='Vaccination').id;
 assert.deepEqual(ids(c.priceMatches()).sort(),['dog-v','dog-v-name']);
});

test('primary procedure determines category without hiding vaccine and care variants',()=>{
 const {c}=fixture();
 for(const [name,category] of [
  ['Kastration inkl. sundhedstjek og vaccination','Operation'],
  ['Sterilisation inkl. sundhedstjek og vaccination','Operation'],
  ['Vaccination ved operation inkl. vaccine','Vaccination'],
  ['Chipmærkning i forbindelse med operation','Andet'],
  ['Øretatovering i forbindelse med operation','Andet'],
  ['Sundhedseftersyn','Undersøgelse'],
  ['Sundhedseftersyn og vaccination','Vaccination'],
  ['CT-scanning','Undersøgelse'],
  ['Titertest','Vaccination']
 ])assert.equal(c.treatmentCategory(name),category,name);
});
test('contact suggestions infer treatment species even when no animal is selected',()=>{
 const {c,cells,ids}=fixture();
 c.selectedSpecies='';cells.place.value='';cells.radiusSelect.value='all';
 c.businesses.push({id:'cat-unknown',name:'Cat Salon',category:'Mobil kattefrisør',species:[]},{id:'dog-unknown',name:'Dog Salon',category:'Hundefrisør',species:[]},{id:'cat-english',name:'Cat English',category:'groomer',species:['cat']},{id:'horse-only',name:'Horse Clinic',category:'Hesteklinik',species:[]},{id:'catvet',name:'Katteklinik',category:'Katteklinik',species:[]});
 const contacts=ids(c.getFilteredBusinesses([], 'all'));
 assert.ok(contacts.includes('cat-unknown')&&contacts.includes('cat-english'));
 assert.ok(!contacts.includes('dog')&&!contacts.includes('dog-unknown')&&!contacts.includes('horse-only')&&!contacts.includes('catvet'));
 c.treatments.push({id:'consult',name:'Konsultation',species_id:'cat'});
 cells.treatmentSelect.value='consult';
 assert.deepEqual(ids(c.getFilteredBusinesses([],'all')),['catvet']);
});
test('relevant providers for both animals, excluding unsupported horse clinics and non-vets',()=>{
 const {c,cells,ids}=fixture();
 c.species.push({id:'dog',name:'Hund'});
 c.treatments=[{id:'cat-vaccine',name:'Vaccination',species_id:'cat'},{id:'dog-vaccine',name:'Vaccination',species_id:'dog'}];
 c.selectedSpecies='';cells.place.value='';cells.radiusSelect.value='all';cells.treatmentSelect.value='dog-vaccine';
 c.businesses=[
  {id:'catvet',name:'catvet',category:'cat_clinic',species:[]},
  {id:'dogvet',name:'dogvet',category:'veterinary_practice',species:['dog']},
  {id:'horsevet',name:'horsevet',category:'horse_clinic',species:[]},
  {id:'groomer',name:'groomer',category:'Hundefrisør',species:['Hund']},
  {id:'both',name:'both',category:'Dyreklinik',species:['hund','kat']}
 ];
 assert.deepEqual(ids(c.getFilteredBusinesses([],'all')),['both','catvet','dogvet']);
 c.selectedSpecies='dog';
 assert.deepEqual(ids(c.getFilteredBusinesses([],'all')),['both','dogvet']);
});

test('generic grooming profiles must have animal evidence before appearing in specific suggestions',()=>{
 const {c}=fixture();
 c.businesses=[{id:'one',name:'Hairy Huskies Hundesalon',category:'groomer',species:[]},{id:'two',name:'Unknown Grooming',category:'groomer',species:[]},{id:'three',name:'Kattefrisør',category:'groomer',species:[]},{id:'four',name:'Multi Groom',category:'Hunde- og kattefrisør',species:[]}];
 assert.equal(c.contactProviderSupportsAnimal(c.businesses[0],['kat']),false);
 assert.equal(c.contactProviderSupportsAnimal(c.businesses[1],['kat']),false);
 assert.equal(c.contactProviderSupportsAnimal(c.businesses[2],['kat']),true);
 assert.equal(c.contactProviderSupportsAnimal(c.businesses[3],['kat']),true);
});
