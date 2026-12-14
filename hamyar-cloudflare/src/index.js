import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
const TEHRAN='Asia/Tehran';
const GRADES=['هفتم','هشتم','نهم','دهم','یازدهم','دوازدهم'];
const FIELDS=['علوم تجربی','ریاضی فیزیک','علوم انسانی'];
const SECOND=['دهم','یازدهم','دوازدهم'];
const now=()=>new Date().toISOString();
const faDate=d=>new Intl.DateTimeFormat('en-CA',{timeZone:TEHRAN,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const json=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const esc=(s)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// اجرای کار در پس‌زمینه (بدون مسدود کردن پاسخ به کاربر)
function bg(env,p){p=Promise.resolve(p).catch(()=>{});if(env.__ctx)env.__ctx.waitUntil(p);return p}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// لاگ در پس‌زمینه و با یک batch (قبلاً ۲ کوئری پشت‌سرهم و منتظر‌مانده بود)
function log(env,cid,event,detail='',severity='info'){const t=now();const st=[env.DB.prepare('INSERT INTO activity_log(chat_id,event,detail,created_at,severity) VALUES(?,?,?,?,?)').bind(cid?String(cid):null,event,String(detail).slice(0,1500),t,severity)];if(cid)st.push(env.DB.prepare('UPDATE users SET last_seen=?,last_action=? WHERE chat_id=?').bind(t,event,String(cid)));bg(env,env.DB.batch(st))}
async function api(env,method,params={}){if(!env.BOT_TOKEN)throw Error('BOT_TOKEN تنظیم نشده است');env.__calls=(env.__calls||0)+1;let r,j;try{r=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(params),signal:AbortSignal.timeout(20000)});j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر API'}))}catch(e){j={ok:false,description:'خطای شبکه: '+String(e)};log(env,params.chat_id||null,'api_error',method+': '+j.description,'error');return j}if(!r.ok||!j.ok)log(env,params.chat_id||null,'api_error',method+': '+(j.description||r.status),'error');return j}
const homeKb={keyboard:[[{text:'🏠 منوی اصلی'}]],resize_keyboard:true};
async function send(env,cid,text,keyboard=true){return api(env,'sendMessage',{chat_id:cid,text:String(text),...(keyboard?{reply_markup:homeKb}:{})})}
async function inline(env,cid,text,buttons){return api(env,'sendMessage',{chat_id:cid,text,reply_markup:{inline_keyboard:buttons}})}
async function edit(env,cid,mid,text,buttons){return api(env,'editMessageText',{chat_id:cid,message_id:mid,text,reply_markup:{inline_keyboard:buttons}})}
const btn=(text,callback_data)=>({text,callback_data});
async function state(env,cid,action,payload={}){await env.DB.prepare('INSERT INTO user_state(chat_id,action,payload,updated_at) VALUES(?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET action=excluded.action,payload=excluded.payload,updated_at=excluded.updated_at').bind(String(cid),action,JSON.stringify(payload),now()).run()}
async function getState(env,cid){let r=await env.DB.prepare('SELECT action,payload FROM user_state WHERE chat_id=?').bind(String(cid)).first();try{return r?{action:r.action,payload:JSON.parse(r.payload||'{}')}:{action:null,payload:{}}}catch{return {action:r?.action,payload:{}}}}
async function clearState(env,cid){await env.DB.prepare('DELETE FROM user_state WHERE chat_id=?').bind(String(cid)).run()}
async function user(env,cid){return env.DB.prepare('SELECT * FROM users WHERE chat_id=?').bind(String(cid)).first()}
async function active(env,cid){let r=await env.DB.prepare('SELECT expires_at,is_active FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();return !!(r&&r.is_active&&r.expires_at&&Date.parse(r.expires_at)>Date.now())}
async function purchased(env,cid){let [p,s]=await Promise.all([env.DB.prepare("SELECT id FROM payments WHERE chat_id=? AND status='approved' LIMIT 1").bind(String(cid)).first(),env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=?').bind(String(cid)).first()]);return !!(p||s?.expires_at)}
function authenticated(u){if(!u)return false;if(u.user_type==='free')return true;if(u.user_type!=='student'||!GRADES.includes(u.grade||''))return false;return !SECOND.includes(u.grade)||(FIELDS.includes(u.field||''))}
async function start(env,cid,mid){let b=[[btn('🎓 دانش‌آموز هستم','reg:type:student')],[btn('🧰 کاربر آزاد هستم','reg:type:free')]];let t='سلام! به همیار خوش آمدید 🌟\n\nامکانات همیار: درسنامه و نمونه‌سؤال، ابزارهای PDF و تصویر، ترجمه، انگیزشی، روزشمار، دعوت دوستان و اشتراک.\n\nبرای شروع نوع حساب خود را انتخاب کنید.';await send(env,cid,'برای بازگشت در هر مرحله، دکمه ثابت «🏠 منوی اصلی» را بزنید.');if(mid)await edit(env,cid,mid,t,b);else await inline(env,cid,t,b)}
async function menu(env,cid,mid){let u=await user(env,cid);if(!authenticated(u))return start(env,cid,mid);let [sub,bought]=await Promise.all([active(env,cid),purchased(env,cid)]),rows=[];if(u.user_type==='student')rows.push([btn('📚 درسنامه','m:lessons')],[btn('📝 نمونه سوالات','m:samples')]);rows.push([btn('🛠 ابزارها','m:tools')],[btn('🌱 انگیزشی','m:motivation')],[btn('⏳ روزشمار','m:countdown')]);if(bought)rows.push([btn('👥 دعوت از دوستان','m:invite')]);if(!sub)rows.push([btn('💳 خرید اشتراک','m:payment')]);rows.push([btn('👤 پروفایل','m:profile')]);let t='🏠 منوی اصلی همیار\n\n'+(u.user_type==='student'?'حساب دانش‌آموزی':'حساب کاربر آزاد');if(u.user_type==='student'&&!sub)t+='\n\n🔒 برای دریافت محتوای آموزشی و استفاده از ابزارها، اشتراک یک‌ماهه تهیه کنید.';if(mid){let r=await edit(env,cid,mid,t,rows);if(!r.ok)await inline(env,cid,t,rows)}else await inline(env,cid,t,rows)}
async function requireSub(env,cid,mid){let b=[[btn('💳 خرید اشتراک','m:payment')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,'🔒 این قابلیت به اشتراک فعال نیاز دارد.',b);else await inline(env,cid,'🔒 این قابلیت به اشتراک فعال نیاز دارد.',b)}
async function paymentMenu(env,cid,mid){let price=Number(env.SUBSCRIPTION_PRICE||99000),card=env.CARD_NUMBER||'شماره کارت هنوز توسط مدیر تنظیم نشده است.',holder=env.CARD_HOLDER||'';let t=`💳 خرید اشتراک همیار\n\nمبلغ: ${price.toLocaleString('en-US')} تومان\nمدت: ${env.SUBSCRIPTION_DAYS||30} روز\n\nشماره کارت: ${card}\nصاحب کارت: ${holder}\n\nپس از پرداخت، تصویر فیش را ارسال کنید.`;let b=[[btn('📤 ارسال فیش پرداخت','p:receipt')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,t,b);else await inline(env,cid,t,b)}
async function countdown(env,cid){let u=await user(env,cid),key=u?.grade==='نهم'?'TIZHOOSHAN_DATE':u?.field==='علوم تجربی'?'KONKUR_EXPERIMENTAL_DATE':u?.field==='ریاضی فیزیک'?'KONKUR_MATH_DATE':u?.field==='علوم انسانی'?'KONKUR_HUMANITIES_DATE':'TIZHOOSHAN_DATE';let date=await env.DB.prepare('SELECT value FROM bot_settings WHERE key=?').bind(key).first();let d=date?.value;if(!d)return '⏳ روزشمار\n\nتاریخ رسمی این آزمون هنوز توسط مدیر ثبت نشده است.';let n=Math.ceil((new Date(d+'T00:00:00+03:30')-Date.now())/86400000);return `⏳ روزشمار تا آزمون\nتاریخ: ${d}\n${n>=0?`${n} روز باقی مانده`:`${Math.abs(n)} روز از تاریخ گذشته`}`}
async function motivation(env,cid){let r=await env.DB.prepare('SELECT text FROM motivations ORDER BY id').all();if(!r.results.length)return send(env,cid,'🌱 هر روز فرصتی تازه برای پیشرفت است.');let cur=await env.DB.prepare('SELECT position FROM motivation_cursor WHERE id=1').first(),i=(cur?.position||0)%r.results.length;await env.DB.prepare('UPDATE motivation_cursor SET position=? WHERE id=1').bind(i+1).run();return send(env,cid,'🌱 '+r.results[i].text)}
async function showTools(env,cid,mid){let b=[[btn('🧩 ادغام PDF','t:merge')],[btn('✂️ تقطیع PDF','t:split')],[btn('🖼 عکس به PDF','t:img2pdf')],[btn('📄 PDF به عکس','t:pdf2img')],[btn('🌐 ترجمه متن','t:translate')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,'🛠 ابزارهای همیار را انتخاب کنید:',b);else await inline(env,cid,'🛠 ابزارهای همیار را انتخاب کنید:',b)}
async function sendContent(env,cid,rows){if(!rows.length)return send(env,cid,'برای این دسته هنوز فایلی ثبت نشده است.');for(let n of rows)await api(env,'sendDocument',{chat_id:cid,document:n.file_id,caption:`📚 ${n.title}\n${n.subject||''}${n.chapter?' / '+n.chapter:''}`})}
async function contentMenu(env,cid,mid,kind){let u=await user(env,cid);if(!u||u.user_type!=='student'||!(await active(env,cid)))return requireSub(env,cid,mid);let rows=await env.DB.prepare('SELECT DISTINCT subject FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') ORDER BY subject').bind(kind,u.grade,u.field||'').all();if(!rows.results.length)return send(env,cid,'هنوز محتوایی برای پایه شما ثبت نشده است.');let b=rows.results.map((x,i)=>[btn(x.subject,`c:s:${kind}:${i}`)]);await state(env,cid,'nav_subject',{kind,subjects:rows.results.map(x=>x.subject)});b.push([btn('🏠 منوی اصلی','m:home')]);await edit(env,cid,mid,kind==='note'?'📚 درسنامه | درس موردنظر را انتخاب کنید:':'📝 نمونه‌سؤال | درس موردنظر را انتخاب کنید:',b)}
async function adminMenu(env,cid,mid){let b=[[btn('➕ افزودن درسنامه','a:add:note')],[btn('➕ افزودن نمونه‌سؤال','a:add:sample')],[btn('🗂 مدیریت و حذف محتوا','a:manage')],[btn('💳 بررسی پرداخت‌ها','a:payments')],[btn('📊 آمار و گزارش','a:stats')],[btn('⚙️ تنظیم مدیر بررسی فیش','a:setpay')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,'پنل مدیریت همیار:',b);else await inline(env,cid,'پنل مدیریت همیار:',b)}
async function isAdmin(env,cid){
  const id = String(cid);

  return (
    (!!env.ADMIN_ID && id === String(env.ADMIN_ID)) ||
    (!!env.ADMIN_PAY_ID && id === String(env.ADMIN_PAY_ID))
  );
}async function activate(env,cid,days){let old=await env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=? AND is_active=1').bind(String(cid)).first();let start=Date.now();if(old?.expires_at&&Date.parse(old.expires_at)>start)start=Date.parse(old.expires_at);let exp=new Date(start+days*86400000).toISOString();await env.DB.prepare('INSERT INTO subscriptions(chat_id,expires_at,is_active,reminded_3d,updated_at) VALUES(?,?,1,0,?) ON CONFLICT(chat_id) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,reminded_3d=0,updated_at=excluded.updated_at').bind(String(cid),exp,now()).run();return exp}
async function handleCallback(env,cb){let m=cb.message||{},cid=m.chat?.id,mid=m.message_id,data=cb.data||'';if(!cid)return;bg(env,api(env,'answerCallbackQuery',{callback_query_id:cb.id}));log(env,cid,'callback',data);let u=await user(env,cid),admin=await isAdmin(env,cid);if(data.startsWith('reg:type:')){let kind=data.split(':')[2];await env.DB.prepare('UPDATE users SET user_type=?,grade=?,field=?,is_approved=1 WHERE chat_id=?').bind(kind,kind==='free'?'':'', '',String(cid)).run();if(kind==='student'){await edit(env,cid,mid,'پایه تحصیلی را انتخاب کنید:',GRADES.map(g=>[btn(g,'reg:grade:'+g)]))}else await menu(env,cid,mid);return}if(data.startsWith('reg:grade:')){let g=data.slice(10);if(!GRADES.includes(g))return;await env.DB.prepare('UPDATE users SET grade=? WHERE chat_id=?').bind(g,String(cid)).run();if(SECOND.includes(g))await edit(env,cid,mid,'رشته تحصیلی را انتخاب کنید:',FIELDS.map(f=>[btn(f,'reg:field:'+f)]));else await menu(env,cid,mid);return}if(data.startsWith('reg:field:')){let f=data.slice(10);if(!FIELDS.includes(f))return;await env.DB.prepare('UPDATE users SET field=? WHERE chat_id=?').bind(f,String(cid)).run();await menu(env,cid,mid);return}if(!admin&&!authenticated(u))return start(env,cid,mid);
if(data==='m:home'){await clearState(env,cid);return menu(env,cid,mid)}if(data==='m:payment')return paymentMenu(env,cid,mid);if(data==='p:receipt'){await state(env,cid,'receipt_wait');return send(env,cid,'تصویر فیش پرداخت را ارسال کنید.')}if(data==='m:profile'){let exp=await env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();return edit(env,cid,mid,`👤 پروفایل\nنام: ${u.first_name||'—'}\nنوع حساب: ${u.user_type}\nپایه: ${u.grade||'—'}\nرشته: ${u.field||'—'}\nاشتراک: ${await active(env,cid)?exp.expires_at.slice(0,10):'غیرفعال'}` ,[[btn('🏠 منوی اصلی','m:home')]])}if(data==='m:countdown')return edit(env,cid,mid,await countdown(env,cid),[[btn('🏠 منوی اصلی','m:home')]]);if(data==='m:motivation')return motivation(env,cid);if(data==='m:tools'){if(!(await active(env,cid)))return requireSub(env,cid,mid);return showTools(env,cid,mid)}if(data==='m:lessons'||data==='m:samples')return contentMenu(env,cid,mid,data==='m:lessons'?'note':'sample');if(data==='m:invite'){if(!(await purchased(env,cid)))return send(env,cid,'🔒 دعوت از دوستان پس از اولین خرید اشتراک فعال می‌شود.');let stats=await env.DB.prepare('SELECT COUNT(*) total,SUM(purchased) bought FROM referrals WHERE inviter_id=?').bind(String(cid)).first();let link=`https://splus.ir/${env.BOT_USERNAME||'hamyarr_bot'}?start=ref_${cid}`;return send(env,cid,`👥 لینک دعوت شما:\n${link}\nدعوت‌شده: ${stats.total||0}\nخریدار: ${stats.bought||0}`)}
if(data.startsWith('c:s:')){if(!(await active(env,cid)))return requireSub(env,cid,mid);let [, ,kind,index]=data.split(':'),st=await getState(env,cid),subject=st.payload.subjects?.[Number(index)];if(!subject)return send(env,cid,'فهرست منقضی شده است؛ دوباره انتخاب کنید.');let chapters=await env.DB.prepare('SELECT DISTINCT chapter FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=? ORDER BY chapter').bind(kind,u.grade,u.field||'',subject).all();if(!chapters.results.length){let files=await env.DB.prepare('SELECT * FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=?').bind(kind,u.grade,u.field||'',subject).all();await clearState(env,cid);return sendContent(env,cid,files.results)}await state(env,cid,'nav_chapter',{kind,subject,chapters:chapters.results.map(x=>x.chapter)});return edit(env,cid,mid,'فصل موردنظر را انتخاب کنید:',chapters.results.map((x,i)=>[btn('📖 '+x.chapter,`c:c:${i}`)]))}if(data.startsWith('c:c:')){let st=await getState(env,cid),chapter=st.payload.chapters?.[Number(data.split(':')[2])];if(!chapter)return send(env,cid,'فهرست منقضی شده است.');let files=await env.DB.prepare('SELECT * FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=? AND chapter=?').bind(st.payload.kind,u.grade,u.field||'',st.payload.subject,chapter).all();await clearState(env,cid);return sendContent(env,cid,files.results)}
if(data.startsWith('t:')){if(!(await active(env,cid)))return requireSub(env,cid,mid);let a=data.slice(2);if(a==='done'){let st=await getState(env,cid);if(!['merge','img2pdf'].includes(st.action)||!st.payload.files?.length)return send(env,cid,'فایلی دریافت نشده است.');await state(env,cid,'processing',st.payload);return runProcessor(env,cid,st.action,st.payload)}if(['merge','img2pdf'].includes(a)){await state(env,cid,a,{files:[]});return inline(env,cid,'فایل‌ها را ارسال کنید؛ پس از پایان، دکمه پردازش را بزنید.',[[btn('✅ اتمام و پردازش','t:done')],[btn('❌ لغو','m:home')]])}if(a==='split'){await state(env,cid,'split_wait');return send(env,cid,'فایل PDF را ارسال کنید.')}if(a==='pdf2img'){await state(env,cid,'pdf2img_wait');return send(env,cid,`فایل PDF را ارسال کنید؛ سقف ${env.MAX_PDF_PAGES||300} صفحه.`)}if(a==='translate'){await state(env,cid,'translate_wait');return send(env,cid,'متن موردنظر برای ترجمه را ارسال کنید.')}}
if(admin||String(cid)===String(env.ADMIN_PAY_ID||'')){if(data==='a:home')return adminMenu(env,cid,mid);if(data==='a:adddone'){let st=await getState(env,cid);if(st.action==='admin_file'){await clearState(env,cid);await send(env,cid,'✅ ثبت فایل‌ها به پایان رسید.');return adminMenu(env,cid)}return send(env,cid,'فرایند افزودن فایلی فعال نیست.')}if(data.startsWith('a:add:')){let kind=data.split(':')[2];await state(env,cid,'admin_grade',{kind});return edit(env,cid,mid,'پایه را انتخاب کنید:',GRADES.map(g=>[btn(g,'a:grade:'+g)]))}if(data.startsWith('a:grade:')){let st=await getState(env,cid),grade=data.slice(8);if(!GRADES.includes(grade))return;st.payload.grade=grade;await state(env,cid,'admin_field',st.payload);if(SECOND.includes(grade))return edit(env,cid,mid,'رشته:',FIELDS.map(f=>[btn(f,'a:field:'+f)]));st.payload.field='';await state(env,cid,'admin_subject',st.payload);return send(env,cid,'نام درس را ارسال کنید:')}if(data.startsWith('a:field:')){let st=await getState(env,cid);st.payload.field=data.slice(8);await state(env,cid,'admin_subject',st.payload);return send(env,cid,'نام درس را ارسال کنید:')}if(data==='a:manage')return edit(env,cid,mid,'نوع محتوا:',[[btn('درسنامه','a:manage:note')],[btn('نمونه‌سؤال','a:manage:sample')]]);if(data.startsWith('a:manage:')){await state(env,cid,'admin_manage_grade',{kind:data.split(':')[2]});return edit(env,cid,mid,'پایه:',GRADES.map(g=>[btn(g,'a:managegrade:'+g)]))}if(data.startsWith('a:managegrade:')){let st=await getState(env,cid),g=data.slice(14);let r=await env.DB.prepare('SELECT * FROM notes WHERE kind=? AND grade=? ORDER BY id DESC LIMIT 40').bind(st.payload.kind,g).all();return edit(env,cid,mid,'برای حذف انتخاب کنید:',r.results.map(n=>[btn(`${n.title} | ${n.subject}/${n.chapter}`,`a:del:${n.id}`)]))}if(data.startsWith('a:del:')){await env.DB.prepare('DELETE FROM notes WHERE id=?').bind(Number(data.slice(6))).run();await log(env,cid,'content_deleted',data.slice(6));return send(env,cid,'محتوا حذف شد.')}if(data==='a:payments'){let r=await env.DB.prepare("SELECT p.*,u.first_name FROM payments p LEFT JOIN users u USING(chat_id) WHERE p.status='pending' ORDER BY p.id").all();for(let p of r.results){await inline(env,cid,`فیش #${p.id} | ${p.first_name||''} (${p.chat_id}) | ${p.amount}`,[[btn('تأیید',`a:payok:${p.id}`),btn('رد',`a:payno:${p.id}`)]]);if(p.receipt_file_id)await api(env,p.receipt_type==='document'?'sendDocument':'sendPhoto',{chat_id:cid,[p.receipt_type==='document'?'document':'photo']:p.receipt_file_id})}return}if(data.startsWith('a:payok:')||data.startsWith('a:payno:')){let id=Number(data.split(':')[2]),p=await env.DB.prepare('SELECT * FROM payments WHERE id=?').bind(id).first();if(!p||p.status!=='pending')return send(env,cid,'این پرداخت قبلاً بررسی شده است.');let ok=data.startsWith('a:payok:');await env.DB.prepare('UPDATE payments SET status=?,reviewed_at=? WHERE id=?').bind(ok?'approved':'rejected',now(),id).run();if(ok){await activate(env,p.chat_id,Number(env.SUBSCRIPTION_DAYS||30));await env.DB.prepare('UPDATE referrals SET purchased=1 WHERE invitee_id=?').bind(p.chat_id).run();await send(env,p.chat_id,'✅ پرداخت تأیید شد؛ اشتراک شما فعال شد.');await menu(env,p.chat_id)}else await send(env,p.chat_id,'پرداخت تأیید نشد.');return}if(data==='a:stats'){let s=await stats(env);return send(env,cid,`کاربران: ${s.users}\nاشتراک فعال: ${s.active_subscriptions}\nپرداخت در انتظار: ${s.pending_payments}`)}if(data==='a:setpay'){await state(env,cid,'admin_pay_id_wait');return send(env,cid,'شناسه عددی مدیر بررسی فیش را ارسال کنید.')}}}
async function getSoroushFile(env,fileId){
  const meta=await api(env,'getFile',{file_id:fileId});
  if(!meta?.ok)throw Error(meta?.description||'دریافت مشخصات فایل از سروش ناموفق بود');
  const path=meta.result?.file_path||meta.result?.filePath||meta.result?.path;
  if(!path)throw Error('API سروش مسیر دانلود فایل را برنگرداند؛ قالب پاسخ getFile باید بررسی شود.');
  const url=path.startsWith('http')?path:`https://api.splus.ir/file/bot${env.BOT_TOKEN}/${String(path).replace(/^\//,'')}`;
  const r=await fetch(url);
  if(!r.ok)throw Error(`دانلود فایل از سروش ناموفق بود (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}
async function sendBinaryDocument(env,cid,bytes,filename,caption='فایل آماده شد.'){
  const form=new FormData();form.set('chat_id',String(cid));form.set('caption',caption);
  form.set('document',new Blob([bytes],{type:'application/octet-stream'}),filename);
  const r=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/sendDocument`,{method:'POST',body:form});
  const j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر هنگام ارسال فایل'}));
  if(!r.ok||!j.ok)throw Error(j.description||`ارسال فایل ناموفق بود (${r.status})`);
  return j;
}
async function translateAndSend(env,cid,text){
  if(text.length>4500)return send(env,cid,'متن بیش از ۴۵۰۰ نویسه است. لطفاً آن را کوتاه‌تر کنید.');
  try{
    let result='';
    if(env.TRANSLATE_URL){
      const r=await fetch(env.TRANSLATE_URL,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({q:text,source:'auto',target:'fa',format:'text'})});
      const j=await r.json();if(!r.ok)throw Error(j.error||'خطای سرویس ترجمه');result=j.translatedText||j.translation||'';
    }else{
      const url='https://api.mymemory.translated.net/get?q='+encodeURIComponent(text)+'&langpair=autodetect|fa';
      const r=await fetch(url);const j=await r.json();if(!r.ok||j.responseStatus!==200)throw Error(j.responseDetails||'سرویس ترجمه پاسخ نداد');result=j.responseData?.translatedText||'';
    }
    if(!result)throw Error('ترجمه خالی دریافت شد');
    await log(env,cid,'translation_completed',`${text.length} chars`);
    return send(env,cid,'🌐 ترجمه:\n\n'+result);
  }catch(e){await log(env,cid,'translation_error',String(e),'error');return send(env,cid,'⚠️ سرویس ترجمه فعلاً پاسخ‌گو نیست. کمی بعد دوباره تلاش کنید.');}
}
async function runProcessor(env,cid,action,payload){
  try{
    const max=Number(env.MAX_UPLOAD_MB||40)*1024*1024;
    const load=async f=>{const b=await getSoroushFile(env,f.file_id);if(b.byteLength>max)throw Error('حجم یکی از فایل‌ها از سقف مجاز بیشتر است.');return b};
    let output,filename='hamyar-output.pdf',caption='✅ فایل پردازش‌شده توسط همیار';
    if(action==='merge'){
      const out=await PDFDocument.create();let count=0;
      for(const f of payload.files||[]){const bytes=await load(f);const doc=await PDFDocument.load(bytes,{ignoreEncryption:false});count+=doc.getPageCount();if(count>Number(env.MAX_PDF_PAGES||300))throw Error('تعداد صفحات مجموع فایل‌ها از سقف مجاز بیشتر است.');const pages=await out.copyPages(doc,doc.getPageIndices());for(const page of pages)out.addPage(page)}
      output=await out.save();filename='hamyar-merged.pdf';
    }else if(action==='split'){
      const bytes=await load({file_id:payload.file_id});const src=await PDFDocument.load(bytes);const total=src.getPageCount(),a=Number(payload.start_page),b=Number(payload.end_page);
      if(!Number.isInteger(a)||!Number.isInteger(b)||a<1||b<a||b>total)throw Error(`بازه نامعتبر است؛ فایل ${total} صفحه دارد.`);
      if(b-a+1>Number(env.MAX_PDF_PAGES||300))throw Error('تعداد صفحات انتخاب‌شده از سقف مجاز بیشتر است.');
      const out=await PDFDocument.create();const pages=await out.copyPages(src,Array.from({length:b-a+1},(_,i)=>a-1+i));for(const page of pages)out.addPage(page);output=await out.save();filename=`hamyar-pages-${a}-${b}.pdf`;
    }else if(action==='img2pdf'){
      const out=await PDFDocument.create();let count=0;
      for(const f of payload.files||[]){const bytes=await load(f);let img;try{img=await out.embedJpg(bytes)}catch{try{img=await out.embedPng(bytes)}catch{throw Error('فرمت تصویر پشتیبانی نمی‌شود؛ عکس را با فرمت JPG یا PNG ارسال کنید.')}}
        const page=out.addPage([img.width,img.height]);page.drawImage(img,{x:0,y:0,width:img.width,height:img.height});count++;if(count>Number(env.MAX_PDF_PAGES||300))throw Error('تعداد تصاویر بیش از سقف مجاز است.')}
      if(!count)throw Error('هیچ تصویری دریافت نشد.');output=await out.save();filename='hamyar-images.pdf';
    }else if(action==='pdf2img'){
      if(!env.CONVERTAPI_SECRET)throw Error('برای تبدیل PDF به عکس، کلید ConvertAPI لازم است. مدیر باید CONVERTAPI_SECRET را ثبت کند.');
      const bytes=await load({file_id:payload.file_id});const form=new FormData();form.set('File',new Blob([bytes],{type:'application/pdf'}),'input.pdf');
      const r=await fetch('https://v2.convertapi.com/convert/pdf/to/jpg?Secret='+encodeURIComponent(env.CONVERTAPI_SECRET),{method:'POST',body:form});const j=await r.json();if(!r.ok||!j.Files?.length)throw Error(j.Message||'تبدیل PDF به تصویر ناموفق بود');
      const zip=new JSZip();for(let i=0;i<j.Files.length;i++){const fr=await fetch(j.Files[i].Url);if(!fr.ok)throw Error('دریافت تصویر تبدیل‌شده ناموفق بود');zip.file(j.Files[i].FileName||`page-${i+1}.jpg`,await fr.arrayBuffer())}
      output=await zip.generateAsync({type:'uint8array',compression:'DEFLATE'});filename='hamyar-pdf-images.zip';caption='🖼 تصاویر صفحات PDF در فایل ZIP';
    }else throw Error('عملیات ناشناخته است.');
    await sendBinaryDocument(env,cid,output,filename,caption);await log(env,cid,'file_processed',action);await clearState(env,cid);
  }catch(e){await log(env,cid,'processor_error',String(e),'error');await send(env,cid,'⚠️ پردازش فایل انجام نشد: '+String(e).slice(0,250));await clearState(env,cid)}
}
async function handleMessage(env,m){let cid=m.chat?.id;if(!cid)return;let txt=(m.text||'').trim();log(env,cid,'message',txt.slice(0,300));let stP=getState(env,cid);let u=await user(env,cid);if(!u){await env.DB.prepare('INSERT INTO users(chat_id,first_name,username,created_at,last_seen) VALUES(?,?,?,?,?)').bind(String(cid),m.from?.first_name||'',m.from?.username||'',now(),now()).run();u=await user(env,cid)}else bg(env,env.DB.prepare('UPDATE users SET first_name=?,username=?,last_seen=? WHERE chat_id=?').bind(m.from?.first_name||u.first_name,m.from?.username||u.username,now(),String(cid)).run());if(txt.startsWith('/start')){let ref=txt.split('ref_')[1];if(ref&&ref!==String(cid)){await env.DB.prepare('INSERT OR IGNORE INTO referrals(inviter_id,invitee_id,created_at) VALUES(?,?,?)').bind(ref,String(cid),now()).run();await env.DB.prepare('UPDATE users SET referrer_id=? WHERE chat_id=?').bind(ref,String(cid)).run()}return authenticated(u)?menu(env,cid):start(env,cid)}if(txt==='/admin'&&await isAdmin(env,cid))return adminMenu(env,cid);if(txt==='🏠 منوی اصلی'||txt==='/menu')return menu(env,cid);let st=await stP,p=st.payload;if(!authenticated(u)&&!st.action)return start(env,cid);
if(st.action==='receipt_wait'&&(m.photo?.length||m.document)){let file=m.photo?.at(-1)?.file_id||m.document?.file_id,type=m.document?'document':'photo';let ins=await env.DB.prepare('INSERT INTO payments(chat_id,amount,receipt_file_id,status,created_at,receipt_type) VALUES(?,?,? ,\'pending\',?,?)').bind(String(cid),Number(env.SUBSCRIPTION_PRICE||99000),file,now(),type).run();let payAdmin=env.ADMIN_PAY_ID||env.ADMIN_ID;if(payAdmin){let q={id:ins.meta.last_row_id};await inline(env,payAdmin,`فیش جدید از ${u.first_name||cid} | ${Number(env.SUBSCRIPTION_PRICE||99000).toLocaleString('en-US')} تومان`,[[btn('تأیید','a:payok:'+q.id),btn('رد','a:payno:'+q.id)]]);await api(env,type==='document'?'sendDocument':'sendPhoto',{chat_id:payAdmin,[type]:file})}await clearState(env,cid);return send(env,cid,'✅ فیش شما ثبت شد و پس از بررسی نتیجه اعلام می‌شود.')}
if(st.action==='admin_subject'&&await isAdmin(env,cid)&&txt){p.subject=txt;await state(env,cid,'admin_chapter',p);return send(env,cid,'نام فصل را ارسال کنید:')}if(st.action==='admin_chapter'&&await isAdmin(env,cid)&&txt){p.chapter=txt;await state(env,cid,'admin_file',p);return inline(env,cid,'فایل PDF را ارسال کنید. پس از افزودن فایل‌ها، دکمه پایان را بزنید.',[[btn('✅ پایان افزودن فایل‌ها','a:adddone')]])}if(st.action==='admin_file'&&await isAdmin(env,cid)&&m.document){if(!(m.document.mime_type||'').includes('pdf'))return send(env,cid,'فقط PDF ارسال کنید.');p.file_id=m.document.file_id;p.suggested_title=(m.document.file_name||'فایل جدید').replace(/\.pdf$/i,'');await state(env,cid,'admin_title',p);return send(env,cid,'عنوان فایل را ارسال کنید: '+p.suggested_title)}if(st.action==='admin_title'&&await isAdmin(env,cid)&&txt){await env.DB.prepare('INSERT INTO notes(title,kind,grade,field,file_id,file_type,uploaded_by,created_at,subject,chapter) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(txt,p.kind,p.grade,p.field||'',p.file_id,'document',String(cid),now(),p.subject||'',p.chapter||'').run();await state(env,cid,'admin_file',p);return inline(env,cid,'✅ فایل ثبت شد. PDF بعدی را ارسال کنید یا افزودن را تمام کنید.',[[btn('✅ پایان افزودن فایل‌ها','a:adddone')]])}
if(st.action==='admin_pay_id_wait'&&await isAdmin(env,cid)&&/^\d{1,20}$/.test(txt)){await env.DB.prepare('INSERT INTO bot_settings(key,value) VALUES(\'admin_pay_id\',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(txt).run();await clearState(env,cid);return send(env,cid,'مدیر بررسی فیش ذخیره شد.')}
if(['merge','img2pdf'].includes(st.action)&&(m.photo?.length||m.document)){if(!(await active(env,cid)))return requireSub(env,cid);let file=m.photo?.at(-1)?.file_id||m.document?.file_id;p.files=p.files||[];p.files.push({file_id:file,type:m.photo?'photo':'document'});await state(env,cid,st.action,p);return send(env,cid,`📥 فایل ${p.files.length} دریافت شد. پس از پایان، دکمه اتمام و پردازش را بزنید.`)}if(st.action==='split_wait'&&m.document){await state(env,cid,'split_range',{file_id:m.document.file_id});return send(env,cid,'بازه صفحات را به شکل «از-تا» ارسال کنید؛ مثال: 2-5')}if(st.action==='split_range'&&/^\s*\d+\s*[-–]\s*\d+\s*$/.test(txt)){let [a,b]=txt.split(/[-–]/).map(Number);return runProcessor(env,cid,'split',{file_id:p.file_id,start_page:a,end_page:b})}if(st.action==='pdf2img_wait'&&m.document)return runProcessor(env,cid,'pdf2img',{file_id:m.document.file_id});if(st.action==='translate_wait'&&txt){await clearState(env,cid);return translateAndSend(env,cid,txt)}if(txt)return send(env,cid,'برای استفاده از همیار، از دکمه‌های منو استفاده کنید.');if(m.document||m.photo)return send(env,cid,'ابتدا ابزار مربوط را از منو انتخاب کنید.')}
async function stats(env){let q=async sql=>(await env.DB.prepare(sql).first())?.n||0;return {users:await q('SELECT COUNT(*) n FROM users'),new_today:await env.DB.prepare('SELECT COUNT(*) n FROM users WHERE substr(created_at,1,10)=?').bind(faDate(new Date())).first().then(x=>x?.n||0),active_subscriptions:await q("SELECT COUNT(*) n FROM subscriptions WHERE is_active=1 AND expires_at>datetime('now')"),inactive_subscriptions:await q("SELECT COUNT(*) n FROM users u LEFT JOIN subscriptions s USING(chat_id) WHERE s.chat_id IS NULL OR s.is_active=0 OR s.expires_at<=datetime('now')"),pending_payments:await q("SELECT COUNT(*) n FROM payments WHERE status='pending'"),notes:await q('SELECT COUNT(*) n FROM notes'),activities:await q('SELECT COUNT(*) n FROM activity_log')}}
async function adminApi(req,env,url){if(!env.ADMIN_DASHBOARD_KEY||req.headers.get('X-Admin-Key')!==env.ADMIN_DASHBOARD_KEY)return json({error:'دسترسی غیرمجاز'},401);let path=url.pathname.split('/').pop(),q='%'+(url.searchParams.get('q')||'').slice(0,80)+'%';if(path==='stats')return json(await stats(env));let rows=[];if(path==='activity'){let r=await env.DB.prepare('SELECT created_at,chat_id,event,detail,severity FROM activity_log WHERE chat_id LIKE ? OR event LIKE ? OR detail LIKE ? ORDER BY id DESC LIMIT 200').bind(q,q,q).all();rows=r.results.map(x=>[x.created_at,x.chat_id,x.event,x.detail,x.severity])}else if(path==='users'){let r=await env.DB.prepare('SELECT u.chat_id,u.first_name,u.username,u.user_type,u.grade,u.field,s.expires_at,u.last_seen FROM users u LEFT JOIN subscriptions s USING(chat_id) WHERE u.chat_id LIKE ? OR u.first_name LIKE ? OR u.username LIKE ? ORDER BY u.created_at DESC LIMIT 200').bind(q,q,q).all();rows=r.results.map(x=>[x.chat_id,x.first_name,x.username,x.user_type,x.grade,x.field,x.expires_at||'—',x.last_seen||'—'])}else if(path==='payments'){let r=await env.DB.prepare('SELECT id,chat_id,amount,status,created_at FROM payments WHERE chat_id LIKE ? OR status LIKE ? ORDER BY id DESC LIMIT 200').bind(q,q).all();rows=r.results.map(x=>[x.id,x.chat_id,x.amount,x.status,x.created_at])}else if(path==='notes'){let r=await env.DB.prepare('SELECT id,title,kind,grade,subject,chapter,created_at FROM notes WHERE title LIKE ? OR subject LIKE ? OR chapter LIKE ? ORDER BY id DESC LIMIT 200').bind(q,q,q).all();rows=r.results.map(x=>[x.id,x.title,x.kind,x.grade,x.subject,x.chapter,x.created_at])}else return json({error:'مسیر نامعتبر'},404);return json({items:rows})}
const UPSERT_SETTING="INSERT INTO bot_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value";
const ALLOWED=['message','callback_query'];
async function webhookOn(env){let r=await env.DB.prepare("SELECT value FROM bot_settings WHERE key='webhook_active'").first();return r?.value==='1'}
// پردازش آپدیت‌ها: چت‌های مختلف موازی، پیام‌های هر چت به‌ترتیب
async function processUpdates(env,list){
  const groups=new Map();
  for(const u of list){const m=u.callback_query?.message||u.message;const k=String(m?.chat?.id??'x');if(!groups.has(k))groups.set(k,[]);groups.get(k).push(u)}
  await Promise.all([...groups.values()].map(async g=>{for(const u of g){try{if(u.callback_query)await handleCallback(env,u.callback_query);else if(u.message)await handleMessage(env,u.message)}catch(e){await log(env,null,'update_exception',String(e),'error')}}}));
}
async function acquireLock(env,ttl){const t=Date.now();const r=await env.DB.prepare("INSERT INTO bot_settings(key,value) VALUES('poll_lock',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(bot_settings.value AS INTEGER)<?").bind(String(t+ttl),t).run();return (r.meta?.changes||0)>0}
// حالت جایگزین (فقط وقتی webhook فعال نیست): polling سریع داخل همان اجرای cron
async function poll(env){
  if(!env.BOT_TOKEN||await webhookOn(env))return;
  const win=Number(env.POLL_WINDOW_MS||55000),gap=Number(env.POLL_INTERVAL_MS||1500),budget=Number(env.SUBREQ_BUDGET||45);
  if(!(await acquireLock(env,win+5000)))return;
  const end=Date.now()+win;
  try{
    let off=await env.DB.prepare("SELECT value FROM bot_settings WHERE key='update_offset'").first(),offset=Number(off?.value||0);
    while(Date.now()<end&&(env.__calls||0)<budget-15){
      const r=await api(env,'getUpdates',{offset,timeout:0,limit:100,allowed_updates:ALLOWED});
      if(!r.ok)break;
      const list=r.result||[];
      if(list.length){
        for(const u of list)offset=Math.max(offset,Number(u.update_id)+1);
        await env.DB.prepare(UPSERT_SETTING).bind('update_offset',String(offset)).run(); // offset قبل از پردازش ذخیره می‌شود تا پیام دوبار پردازش نشود
        await processUpdates(env,list);
      }else await sleep(gap);
    }
  }finally{await env.DB.prepare("UPDATE bot_settings SET value='0' WHERE key='poll_lock'").run()}
}
// یادآوری انقضا + پیام انگیزشی صبحگاهی؛ بین ۸ تا ۱۰ صبح تهران، دسته‌ای در هر دقیقه (برای رعایت سقف subrequest)
async function tick(env){
  const hh=new Intl.DateTimeFormat('en-GB',{timeZone:TEHRAN,hour:'2-digit',hour12:false}).format(new Date());
  if(hh!=='08'&&hh!=='09')return;
  const budget=Number(env.SUBREQ_BUDGET||45);
  let room=()=>Math.max(0,budget-(env.__calls||0)-1);
  const today=faDate(new Date());
  if(room()>0){
    const due=await env.DB.prepare("SELECT s.chat_id FROM subscriptions s WHERE s.is_active=1 AND s.reminded_3d=0 AND date(s.expires_at)=date('now','+3 day') LIMIT ?").bind(room()).all();
    await Promise.all(due.results.map(async x=>{const r=await send(env,x.chat_id,'⏰ فقط ۳ روز تا پایان اشتراک همیار باقی مانده است.');await env.DB.prepare('UPDATE subscriptions SET reminded_3d=1 WHERE chat_id=?').bind(x.chat_id).run()}));
  }
  const n=room();if(n<=0)return;
  const users=await env.DB.prepare("SELECT u.chat_id FROM users u WHERE u.is_approved=1 AND u.is_blocked=0 AND NOT EXISTS(SELECT 1 FROM daily_sends d WHERE d.chat_id=u.chat_id AND d.send_date=? AND d.kind='morning') LIMIT ?").bind(today,n).all();
  if(!users.results.length)return;
  const mot=await env.DB.prepare('SELECT text FROM daily_motivation_content WHERE send_date=?').bind(today).first();
  const text='🌱 پیام انگیزشی امروز\n\n'+(mot?.text||'🌱 هر روز فرصتی تازه برای پیشرفت است.');
  await Promise.all(users.results.map(u=>send(env,u.chat_id,text)));
  // هر کاربر روزی حداکثر یک‌بار تلاش می‌شود (کاربران بلاک‌شده در دقیقه‌های بعد دوباره تکرار نمی‌شوند)
  await env.DB.batch(users.results.map(u=>env.DB.prepare("INSERT OR IGNORE INTO daily_sends(chat_id,send_date,kind) VALUES(?,?,'morning')").bind(u.chat_id,today)));
}
// ثبت/تغییر حالت اتصال: /setup  (webhook)  یا  /setup?mode=poll
async function setup(req,env,url){
  const k=req.headers.get('X-Admin-Key')||url.searchParams.get('key');
  if(!env.ADMIN_DASHBOARD_KEY||k!==env.ADMIN_DASHBOARD_KEY)return json({error:'دسترسی غیرمجاز'},401);
  if(url.searchParams.get('mode')==='poll'){const r=await api(env,'deleteWebhook',{});await env.DB.prepare(UPSERT_SETTING).bind('webhook_active','0').run();return json({mode:'polling',result:r})}
  const secret=env.WEBHOOK_SECRET,hook=`${url.origin}/webhook${secret?'/'+encodeURIComponent(secret):''}`;
  const r=await api(env,'setWebhook',{url:hook,allowed_updates:ALLOWED,...(/^[A-Za-z0-9_-]{1,256}$/.test(secret||'')?{secret_token:secret}:{})});
  await env.DB.prepare(UPSERT_SETTING).bind('webhook_active',r.ok?'1':'0').run();
  return json({mode:r.ok?'webhook':'polling (setWebhook ناموفق بود؛ حالت polling فعال می‌ماند)',webhook_url:hook.replace(/\/webhook\/.+$/,'/webhook/***'),result:r})
}
async function webhook(req,env,ctx,url){
  const secret=env.WEBHOOK_SECRET;
  if(secret){const got=url.pathname.split('/')[2]?decodeURIComponent(url.pathname.split('/')[2]):(req.headers.get('X-Webhook-Secret')||req.headers.get('X-Telegram-Bot-Api-Secret-Token'));if(got!==secret)return json({ok:false},403)}
  let u;try{u=await req.json()}catch{return json({ok:false},400)}
  ctx.waitUntil(processUpdates(env,[u])); // فوراً 200 برمی‌گردد و پردازش در پس‌زمینه انجام می‌شود
  return json({ok:true});
}
export default {
  async fetch(req,env0,ctx){
    const env={...env0,__ctx:ctx,__calls:0};let url=new URL(req.url);
    if(url.pathname==='/health'||url.pathname==='/')return json({ok:true,service:'hamyar-cloudflare-worker',time:now()});
    if(url.pathname.startsWith('/admin/api/'))return adminApi(req,env,url);
    if(url.pathname==='/admin')return env.ASSETS.fetch(new Request(new URL('/index.html',url.origin),req));
    if(url.pathname==='/setup')return setup(req,env,url);
    if(req.method==='POST'&&(url.pathname==='/webhook'||url.pathname.startsWith('/webhook/')))return webhook(req,env,ctx,url);
    return json({error:'not found'},404)
  },
  async scheduled(event,env0,ctx){
    const env={...env0,__ctx:ctx,__calls:0};
    ctx.waitUntil((async()=>{try{await poll(env)}catch(e){await log(env,null,'poll_error',String(e),'error')}try{await tick(env)}catch(e){await log(env,null,'tick_error',String(e),'error')}})());
  }
};
