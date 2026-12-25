import SAHEL_B64 from './sahel-font.js';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
const TEHRAN='Asia/Tehran';
const GRADES=['هفتم','هشتم','نهم'];
const sortChapters=items=>items.sort((a,b)=>{const norm=v=>String(v).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d));return norm(a).localeCompare(norm(b),'fa',{numeric:true,sensitivity:'base'});});
const now=()=>new Date().toISOString();
const faDate=d=>new Intl.DateTimeFormat('en-CA',{timeZone:TEHRAN,year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const faDateTime=d=>new Intl.DateTimeFormat('fa-IR-u-ca-persian',{timeZone:TEHRAN,weekday:'long',year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(d));
async function ensureReferralCode(env,cid){let u=await user(env,cid);if(u?.referral_code)return u.referral_code;for(let i=0;i<4;i++){const code=crypto.randomUUID().replace(/-/g,'').slice(0,9).toUpperCase();try{const r=await env.DB.prepare('UPDATE users SET referral_code=? WHERE chat_id=? AND (referral_code IS NULL OR referral_code=\'\')').bind(code,String(cid)).run();if(r.meta?.changes>0)return code;const again=await user(env,cid);if(again?.referral_code)return again.referral_code;}catch(e){if(i===3)throw e;}}throw Error('ساخت کد دعوت ناموفق بود');}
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
async function active(env,cid){const u=await user(env,cid);if(!u)return false;const valid=r=>!!(r&&r.is_active&&r.expires_at&&Date.parse(r.expires_at)>Date.now());if(u.user_type==='student'){const rows=await env.DB.prepare('SELECT expires_at,is_active FROM grade_subscriptions WHERE chat_id=?').bind(String(cid)).all();if((rows.results||[]).some(valid))return true;const legacy=await env.DB.prepare('SELECT expires_at,is_active FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();return valid(legacy)}const r=await env.DB.prepare('SELECT expires_at,is_active FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();return valid(r)}
async function gradeActive(env,cid,grade){const u=await user(env,cid);if(!u)return false;if(u.user_type==='teacher')return true;if(u.user_type!=='student')return false;if(String(u.grade||'')===String(grade||'')){const own=await env.DB.prepare('SELECT expires_at,is_active FROM grade_subscriptions WHERE chat_id=? AND grade=?').bind(String(cid),String(grade||'')).first();if(own&&own.is_active&&own.expires_at&&Date.parse(own.expires_at)>Date.now())return true;const legacy=await env.DB.prepare('SELECT expires_at,is_active FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();return !!(legacy&&legacy.is_active&&legacy.expires_at&&Date.parse(legacy.expires_at)>Date.now())}const r=await env.DB.prepare('SELECT expires_at,is_active FROM grade_subscriptions WHERE chat_id=? AND grade=?').bind(String(cid),String(grade)).first();return !!(r&&r.is_active&&r.expires_at&&Date.parse(r.expires_at)>Date.now())}
async function activateGrade(env,cid,grade,days){const old=await env.DB.prepare('SELECT expires_at FROM grade_subscriptions WHERE chat_id=? AND grade=? AND is_active=1').bind(String(cid),String(grade)).first();let base=old?.expires_at&&Date.parse(old.expires_at)>Date.now()?Date.parse(old.expires_at):Date.now();const exp=new Date(base+days*86400000).toISOString();await env.DB.prepare('INSERT INTO grade_subscriptions(chat_id,grade,expires_at,is_active,created_at,updated_at) VALUES(?,?,?,1,?,?) ON CONFLICT(chat_id,grade) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,updated_at=excluded.updated_at').bind(String(cid),String(grade),exp,now(),now()).run();return exp}
async function purchased(env,cid){let [p,s]=await Promise.all([env.DB.prepare("SELECT id FROM payments WHERE chat_id=? AND status='approved' LIMIT 1").bind(String(cid)).first(),env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=?').bind(String(cid)).first()]);return !!(p||s?.expires_at)}
function authenticated(u){return !!u&&Number(u.role_selected||0)===1&&['student','teacher','free'].includes(u.user_type)&&(u.user_type!=='student'||GRADES.includes(u.grade||''))}
async function start(env,cid,mid){let b=[[btn('🎓 دانش‌آموز متوسطه اول','reg:type:student')],[btn('👩‍🏫 معلم','reg:type:teacher')],[btn('🧰 کاربر آزاد','reg:type:free')]];let t='سلام! به همیار خوش آمدید 🌟\n\nبرای شروع، نوع حساب خود را انتخاب کنید.\n\nدانش‌آموز: دسترسی به محتوای پایه با اشتراک همان پایه\nمعلم: دسترسی آموزشی به همه پایه‌ها\nکاربر آزاد: دسترسی به ابزارها با اشتراک';await send(env,cid,'برای بازگشت در هر مرحله، دکمه ثابت «🏠 منوی اصلی» را بزنید.');if(mid)await edit(env,cid,mid,t,b);else await inline(env,cid,t,b)}
async function menu(env,cid,mid){let u=await user(env,cid);if(!authenticated(u))return start(env,cid,mid);const sub=await active(env,cid),rows=[];if(u.user_type==='student'){rows.push([btn((sub?'':'🔒 ' )+'📚 درسنامه','m:lessons')],[btn((sub?'':'🔒 ' )+'🧪 ساخت آزمون شخصی','m:exam')],[btn((sub?'':'🔒 ' )+'🛠 ابزارها','m:tools')],[btn('🌱 انگیزشی','m:motivation')],[btn('💰 درآمدزایی','m:invite')]);}else if(u.user_type==='teacher'){rows.push([btn((sub?'':'🔒 ' )+'📚 محتوای آموزشی همه پایه‌ها','m:lessons')],[btn((sub?'':'🔒 ' )+'🖨 ساخت آزمون چاپی','m:exam:print')],[btn((sub?'':'🔒 ' )+'💻 ساخت آزمون HTML','m:exam:html')],[btn((sub?'':'🔒 ' )+'🛠 ابزارها','m:tools')],[btn('🌱 انگیزشی','m:motivation')],[btn('💰 درآمدزایی','m:invite')]);}else{rows.push([btn((sub?'':'🔒 ')+'🛠 ابزارها','m:tools')],[btn('💰 درآمدزایی','m:invite')]);}if(!sub)rows.push([btn('💳 خرید اشتراک','m:payment')]);rows.push([btn('👤 پروفایل','m:profile')]);let role=u.user_type==='student'?'دانش‌آموز متوسطه اول':u.user_type==='teacher'?'معلم':'کاربر آزاد';let t='🏠 منوی اصلی همیار\n\nنقش: '+role;if(u.user_type==='student')t+='\nپایه اصلی: '+(u.grade||'—');if(!sub)t+='\n\n🔒 برای دسترسی به امکانات حساب، اشتراک فعال لازم است.';if(mid){let r=await edit(env,cid,mid,t,rows);if(!r.ok)await inline(env,cid,t,rows)}else await inline(env,cid,t,rows)}
async function requireSub(env,cid,mid){let b=[[btn('💳 خرید اشتراک','m:payment')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,'🔒 این قابلیت به اشتراک فعال نیاز دارد.',b);else await inline(env,cid,'🔒 این قابلیت به اشتراک فعال نیاز دارد.',b)}
async function paymentMenu(env,cid,mid){const u=await user(env,cid),days=Number(env.SUBSCRIPTION_DAYS||30);let text='💳 خرید اشتراک همیار\nمدت هر اشتراک: '+days+' روز\n\n',buttons=[];if(u?.user_type==='student'){text+='اشتراک پایه '+u.grade+': ۹۹٬۰۰۰ تومان\nبرای خرید پایه دیگر، از پروفایل اقدام کنید.';await state(env,cid,'purchase_select',{purchase_type:'grade',purchase_grade:u.grade});buttons.push([btn('خرید اشتراک پایه '+u.grade+' | ۹۹٬۰۰۰ تومان','p:buy')]);}else if(u?.user_type==='teacher'){text+='اشتراک معلم: ۳۶۹٬۰۰۰ تومان\nدسترسی به محتوای همه پایه‌ها.';await state(env,cid,'purchase_select',{purchase_type:'teacher',purchase_grade:''});buttons.push([btn('خرید اشتراک معلم','p:buy')]);}else{text+='اشتراک کاربر آزاد: ۹۹٬۰۰۰ تومان\nدسترسی به ابزارهای همیار.';await state(env,cid,'purchase_select',{purchase_type:'free',purchase_grade:''});buttons.push([btn('خرید اشتراک کاربر آزاد','p:buy')]);}buttons.push([btn('🏠 منوی اصلی','m:home')]);if(mid)await edit(env,cid,mid,text,buttons);else await inline(env,cid,text,buttons)}
async function motivation(env,cid){const total=await env.DB.prepare('SELECT COUNT(*) AS n FROM motivations').first();const n=Number(total?.n||0);if(!n)return send(env,cid,'🌱 هر روز فرصتی تازه برای پیشرفت است.');const cursor=await env.DB.prepare('INSERT INTO motivation_cursor(id,position) VALUES(1,1) ON CONFLICT(id) DO UPDATE SET position=motivation_cursor.position+1 RETURNING position').first();const position=Math.max(0,Number(cursor?.position||1)-1)%n;const row=await env.DB.prepare('SELECT text FROM motivations ORDER BY display_order,id LIMIT 1 OFFSET ?').bind(position).first();return send(env,cid,row?.text?'🌱 '+row.text:'🌱 هر روز فرصتی تازه برای پیشرفت است.')}
async function showTools(env,cid,mid){let b=[[btn('🧩 ادغام PDF','t:merge')],[btn('✂️ تقطیع PDF','t:split')],[btn('🖼 عکس به PDF','t:img2pdf')],[btn('📄 PDF به عکس','t:pdf2img')],[btn('🌐 ترجمه متن','t:translate')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,'🛠 ابزارهای همیار را انتخاب کنید:',b);else await inline(env,cid,'🛠 ابزارهای همیار را انتخاب کنید:',b)}
async function sendContent(env,cid,rows){
  if(!rows.length)return send(env,cid,'برای این دسته هنوز فایلی ثبت نشده است.');
  let failed=0;
  for(const n of rows){
    const r=await api(env,'sendDocument',{chat_id:cid,document:n.file_id,caption:`📚 ${n.title}\n${n.subject||''}${n.chapter?' / '+n.chapter:''}`});
    if(!r?.ok)failed++;
  }
  if(failed)await send(env,cid,`⚠️ ارسال ${failed} فایل از ${rows.length} فایل ناموفق بود. لطفاً کمی بعد دوباره تلاش کنید.`);
}
async function contentMenu(env,cid,mid,kind){const u=await user(env,cid);if(!u||!['student','teacher'].includes(u.user_type))return send(env,cid,'این بخش مخصوص دانش‌آموز و معلم است.');if(u.user_type==='teacher'){if(!(await active(env,cid)))return requireSub(env,cid,mid);await state(env,cid,'teacher_content_grade',{kind});return edit(env,cid,mid,'پایه موردنظر برای مشاهده محتوا را انتخاب کنید:',GRADES.map(g=>[btn(g,'teacher:grade:'+g)]));}const available=[];for(const g of GRADES)if(await gradeActive(env,cid,g))available.push(g);if(!available.length)return requireSub(env,cid,mid);if(available.length>1){await state(env,cid,'student_content_grade',{kind,grades:available});return edit(env,cid,mid,'به کدام پایه دسترسی دارید؟ پایه را انتخاب کنید:',available.map(g=>[btn(g,'student:grade:'+g)]));}return showStudentSubjects(env,cid,mid,kind,available[0]);}
async function showStudentSubjects(env,cid,mid,kind,grade){const u=await user(env,cid);if(!await gradeActive(env,cid,grade))return requireSub(env,cid,mid);const rows=await env.DB.prepare('SELECT subject,MIN(subject_order) AS ord FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') GROUP BY subject ORDER BY ord,subject').bind(kind,grade,u.field||'').all();if(!rows.results.length)return send(env,cid,'هنوز محتوایی برای این پایه ثبت نشده است.');const buttons=rows.results.map((x,i)=>[btn(x.subject,`c:s:${kind}:${i}`)]);await state(env,cid,'nav_subject',{kind,grade,subjects:rows.results.map(x=>x.subject)});buttons.push([btn('🏠 منوی اصلی','m:home')]);return edit(env,cid,mid,`📚 درسنامه پایه ${grade} | درس موردنظر را انتخاب کنید:`,buttons)}
async function adminMenu(env,cid,mid){let b=[[btn('➕ افزودن درسنامه','a:add:note')],[btn('🗂 مدیریت و حذف محتوا','a:manage')],[btn('💳 بررسی پرداخت‌ها','a:payments')],[btn('📊 آمار و گزارش','a:stats')],[btn('👤 مدیریت کاربران','a:users')],[btn('⚙️ تنظیم مدیر بررسی فیش','a:setpay')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,'پنل مدیریت همیار:',b);else await inline(env,cid,'پنل مدیریت همیار:',b)}
async function isAdmin(env,cid){
  return !!env.ADMIN_ID && String(cid)===String(env.ADMIN_ID);
}
async function paymentReviewerId(env){
  const row=await env.DB.prepare("SELECT value FROM bot_settings WHERE key='admin_pay_id'").first();
  return String(row?.value || env.ADMIN_PAY_ID || env.ADMIN_ID || '');
}
async function canReviewPayments(env,cid){
  const id=await paymentReviewerId(env);
  return !!id && String(cid)===id;
}
async function adminSubjectChoices(env,cid,mid,payload){
  const rows=await env.DB.prepare("SELECT DISTINCT subject FROM notes WHERE kind=? AND grade=? AND field=? AND TRIM(subject)<>'' ORDER BY subject").bind(payload.kind,payload.grade,payload.field||'').all();
  await state(env,cid,'admin_subject_choice',{...payload,subjects:rows.results.map(x=>x.subject)});
  const buttons=[[btn('➕ ایجاد دسته جدید','a:subject:new')],...rows.results.map((x,i)=>[btn('📁 '+x.subject,'a:subject:existing:'+i)]),[btn('↩️ بازگشت به پنل','a:home')]];
  const text='دسته درس را انتخاب کنید؛ برای مثال اگر علوم قبلاً ساخته شده، همان را انتخاب کنید تا فایل جدید به آن اضافه شود:';
  return mid?edit(env,cid,mid,text,buttons):inline(env,cid,text,buttons);
}
async function adminChapterChoices(env,cid,mid,payload){
  const rows=await env.DB.prepare("SELECT DISTINCT chapter FROM notes WHERE kind=? AND grade=? AND field=? AND subject=? AND TRIM(chapter)<>'' ORDER BY chapter").bind(payload.kind,payload.grade,payload.field||'',payload.subject).all();
  if(!rows.results.length){await state(env,cid,'admin_chapter',payload);return send(env,cid,'نام فصل یا بخش را ارسال کنید:');}
  const chapters=sortChapters(rows.results.map(x=>x.chapter));
  await state(env,cid,'admin_chapter_choice',{...payload,chapters});
  const buttons=[[btn('➕ فصل / بخش جدید','a:chapter:new')],...chapters.map((chapter,i)=>[btn('📖 '+chapter,'a:chapter:existing:'+i)]),[btn('↩️ پنل مدیریت','a:home')]];
  const text='فصل موجود را انتخاب کنید یا یک فصل / بخش جدید بسازید:';
  return mid?edit(env,cid,mid,text,buttons):inline(env,cid,text,buttons);
}
async function beginAdminFiles(env,cid,payload){
  await state(env,cid,'admin_file',payload);
  return inline(env,cid,`📁 دسته: ${payload.subject} | 📖 ${payload.chapter}\nفایل PDF را ارسال کنید. پس از افزودن فایل‌ها، پایان را بزنید.`,[[btn('✅ پایان افزودن فایل‌ها','a:adddone')],[btn('↩️ افزودن به دسته دیگر','a:add:'+payload.kind)]]);
}
async function activate(env,cid,days){let old=await env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=? AND is_active=1').bind(String(cid)).first();let start=Date.now();if(old?.expires_at&&Date.parse(old.expires_at)>start)start=Date.parse(old.expires_at);let exp=new Date(start+days*86400000).toISOString();await env.DB.prepare('INSERT INTO subscriptions(chat_id,expires_at,is_active,reminded_3d,updated_at) VALUES(?,?,1,0,?) ON CONFLICT(chat_id) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,reminded_3d=0,updated_at=excluded.updated_at').bind(String(cid),exp,now()).run();return exp}

async function baleApi(env,method,params={}){
  if(!env.BALE_BOT_TOKEN)throw Error('BALE_BOT_TOKEN تنظیم نشده است');
  const r=await fetch(`https://tapi.bale.ai/bot${env.BALE_BOT_TOKEN}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(params),signal:AbortSignal.timeout(method==='answerPreCheckoutQuery'?8000:15000)});
  const j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر از بله'}));
  if(!r.ok||!j.ok)log(env,params.chat_id||null,'bale_api_error',method+': '+(j.description||r.status),'error');
  return j;
}
async function deleteUserData(env,cid){
  const id=String(cid);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM withdrawals WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM payments WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM subscriptions WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM grade_subscriptions WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM daily_exam_usage WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM exam_question_history WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM user_state WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM daily_sends WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM incoming_updates WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM chat_locks WHERE chat_id=?').bind(id),
    env.DB.prepare('UPDATE notes SET uploaded_by=NULL WHERE uploaded_by=?').bind(id),
    env.DB.prepare('UPDATE users SET referrer_id=NULL WHERE referrer_id=?').bind(id),
    env.DB.prepare('DELETE FROM activity_log WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM referrals WHERE inviter_id=? OR invitee_id=?').bind(id,id),
    env.DB.prepare('DELETE FROM users WHERE chat_id=?').bind(id)
  ]);
}
async function appendGradeSubscriptionStatements(env,statements,chatId,grades,days,paymentId,reviewToken){const expiries=[];for(const grade of grades){const old=await env.DB.prepare('SELECT expires_at FROM grade_subscriptions WHERE chat_id=? AND grade=? AND is_active=1').bind(String(chatId),String(grade)).first();const base=old?.expires_at&&Date.parse(old.expires_at)>Date.now()?Date.parse(old.expires_at):Date.now();const expiry=new Date(base+days*86400000).toISOString();expiries.push(expiry);statements.push(env.DB.prepare("INSERT INTO grade_subscriptions(chat_id,grade,expires_at,is_active,created_at,updated_at) SELECT ?,?,?,1,?,? WHERE EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?) ON CONFLICT(chat_id,grade) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,updated_at=excluded.updated_at").bind(String(chatId),String(grade),expiry,now(),now(),paymentId,reviewToken));}return expiries;}
async function approveBalePayment(env,paymentRef,chatId,pay){
  const p=await env.DB.prepare("SELECT * FROM payments WHERE payment_ref=? AND gateway='bale'").bind(paymentRef).first();
  if(!p)return {ok:false,reason:'payment_not_found'};
  const expected=Number(p.amount)*10;
  if(String(pay.currency||'')!=='IRR'||Number(pay.total_amount)!==expected)return {ok:false,reason:'amount_or_currency_mismatch'};
  const tx=String(pay.provider_payment_charge_id||pay.telegram_payment_charge_id||pay.transaction_id||pay.trace_no||pay.traceNo||'').trim();
  if(p.status==='approved')return {ok:true,duplicate:true,payment:p,trackingCode:p.tracking_code||tx||('HY-'+String(paymentRef).slice(0,12).toUpperCase())};
  if(p.status!=='pending')return {ok:false,reason:'payment_not_pending'};
  const days=Math.max(1,Math.min(3650,Math.floor(Number(env.SUBSCRIPTION_DAYS||30))));
  const gradePurchase=['grade','grade_bundle'].includes(p.purchase_type);const grades=gradePurchase?String(p.purchase_grade||'').split('|').filter(g=>GRADES.includes(g)):[];if(gradePurchase&&!grades.length)return {ok:false,reason:'invalid_grade_purchase'};const old=!gradePurchase?await env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=? AND is_active=1').bind(String(p.chat_id)).first():null;const base=old?.expires_at&&Date.parse(old.expires_at)>Date.now()?Date.parse(old.expires_at):Date.now();let expiry=new Date(base+days*86400000).toISOString();
  const trackingCode=tx||('HY-'+String(paymentRef).slice(0,12).toUpperCase());const reviewToken=crypto.randomUUID();
  const statements=[env.DB.prepare("UPDATE payments SET status='approved',reviewed_at=?,transaction_id=?,tracking_code=?,bale_chat_id=?,review_token=? WHERE id=? AND status='pending'").bind(now(),tx||null,trackingCode,String(chatId),reviewToken,p.id)];
  if(gradePurchase){const expiries=await appendGradeSubscriptionStatements(env,statements,p.chat_id,grades,days,p.id,reviewToken);expiry=expiries.sort().at(-1)||expiry;}
  else statements.push(env.DB.prepare("INSERT INTO subscriptions(chat_id,expires_at,is_active,reminded_3d,updated_at) SELECT ?,?,1,0,? WHERE EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?) ON CONFLICT(chat_id) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,reminded_3d=0,updated_at=excluded.updated_at").bind(String(p.chat_id),expiry,now(),p.id,reviewToken));
  statements.push(env.DB.prepare("UPDATE users SET referral_credit=referral_credit+(CASE WHEN user_type='teacher' THEN 100000 ELSE 50000 END) WHERE chat_id=(SELECT inviter_id FROM referrals WHERE invitee_id=? AND purchased=0 AND credited=0) AND EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?)").bind(String(p.chat_id),p.id,reviewToken));
  statements.push(env.DB.prepare("UPDATE referrals SET purchased=1,credited=1 WHERE invitee_id=? AND purchased=0 AND EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?)").bind(String(p.chat_id),p.id,reviewToken));
  const result=await env.DB.batch(statements);
  if(!(result?.[0]?.meta?.changes>0))return {ok:false,reason:'concurrent_or_duplicate'};
  const saved=await env.DB.prepare('SELECT * FROM payments WHERE id=?').bind(p.id).first();
  await log(env,p.chat_id,'bale_payment_approved',`payment_id=${p.id}; tracking=${trackingCode}; transaction=${tx}`);
  return {ok:true,duplicate:false,payment:saved,trackingCode,expiry};
}
async function notifyBalePayment(env,paymentResult,baleChatId){
  const p=paymentResult.payment,trackingCode=paymentResult.trackingCode;
  const isGradePurchase=['grade','grade_bundle'].includes(p.purchase_type);const grades=isGradePurchase?String(p.purchase_grade||'').split('|').filter(g=>GRADES.includes(g)):[];const sub=isGradePurchase?await env.DB.prepare(`SELECT MAX(expires_at) AS expires_at FROM grade_subscriptions WHERE chat_id=? AND grade IN (${grades.map(()=>'?').join(',')})`).bind(String(p.chat_id),...grades).first():await env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=?').bind(String(p.chat_id)).first();
  if(p.bale_notified_at)return;
  const date=faDateTime(p.reviewed_at||now());
  const expiry=faDateTime(paymentResult.expiry||sub?.expires_at||now());
  const message=`✅ پرداخت شما با موفقیت انجام شد.\n\nکد پیگیری: ${trackingCode}\nمبلغ: ${Number(p.amount).toLocaleString('fa-IR')} تومان\nزمان پرداخت: ${date}\n\nاشتراک همیار فعال شد.\n${isGradePurchase?'پایه‌های فعال‌شده: '+grades.join('، ')+'\n':''}پایان اشتراک: ${expiry}`;
  const baleSent=await baleApi(env,'sendMessage',{chat_id:baleChatId,text:message});
  if(!baleSent?.ok)throw Error('ارسال کد پیگیری به کاربر بله ناموفق بود: '+(baleSent?.description||'unknown'));
  const soroushSent=await send(env,p.chat_id,`✅ پرداخت بله با موفقیت تأیید شد.\n\n🔎 کد پیگیری: ${trackingCode}\n💳 مبلغ: ${Number(p.amount).toLocaleString('fa-IR')} تومان\n🕒 زمان پرداخت: ${date}\n📅 پایان اشتراک: ${expiry}\n\nاشتراک شما در همیار فعال شد.`);
  if(!soroushSent?.ok)throw Error('ارسال تأیید پرداخت به سروش ناموفق بود: '+(soroushSent?.description||'unknown'));
  const adminId=String(env.ADMIN_ID||'');
  if(adminId)await send(env,adminId,`💳 پرداخت موفق بله\nکاربر سروش: ${p.chat_id}\nکاربر بله: ${baleChatId}\nمبلغ: ${Number(p.amount).toLocaleString('fa-IR')} تومان\nکد پیگیری: ${trackingCode}\nشناسه تراکنش درگاه: ${p.transaction_id||'ارائه نشده'}\nزمان: ${date}`);
  await env.DB.prepare('UPDATE payments SET bale_notified_at=? WHERE id=? AND bale_notified_at IS NULL').bind(now(),p.id).run();
  await menu(env,p.chat_id);
}
async function baleUpdate(req,env,url){
  const secret=env.BALE_WEBHOOK_SECRET;
  if(!secret||url.pathname!==`/bale-webhook/${secret}`)return json({ok:false},403);
  let u;try{u=await req.json()}catch{return json({ok:false},400)}
  if(u.pre_checkout_query){
    const q=u.pre_checkout_query,payload=String(q.invoice_payload||'');
    const p=await env.DB.prepare("SELECT * FROM payments WHERE payment_ref=? AND gateway='bale' AND status='pending'").bind(payload).first();
    const ok=!!p&&String(q.currency||'')==='IRR'&&Number(q.total_amount)===Number(p.amount)*10;
    const answer=await baleApi(env,'answerPreCheckoutQuery',{pre_checkout_query_id:q.id,ok,...(!ok?{error_message:'درخواست پرداخت معتبر یا فعال نیست. دوباره از ربات همیار اقدام کنید.'}:{})});
    return json({ok:!!answer.ok,accepted:ok});
  }
  const m=u.message;
  if(m){
    const cid=m.chat?.id;
    if(m.successful_payment){
      const pay=m.successful_payment;
      const result=await approveBalePayment(env,String(pay.invoice_payload||''),cid,pay);
      if(result.ok){if(!result.payment.bale_notified_at)await notifyBalePayment(env,result,cid);return json({ok:true,paid:true,duplicate:!!result.duplicate});}
      await baleApi(env,'sendMessage',{chat_id:cid,text:'پرداخت دریافت شد، اما تطبیق سفارش انجام نشد. لطفاً با پشتیبانی همیار تماس بگیرید.'});
      return json({ok:true,paid:false});
    }
    const txt=String(m.text||'').trim();
    const match=txt.match(/^\/start(?:@\w+)?\s+pay_([A-Za-z0-9]+)$/);
    if(match){
      const ref=match[1],p=await env.DB.prepare("SELECT * FROM payments WHERE payment_ref=? AND gateway='bale' AND status='pending'").bind(ref).first();
      if(!p)return baleApi(env,'sendMessage',{chat_id:cid,text:'این درخواست پرداخت معتبر نیست یا منقضی شده است. از ربات همیار دوباره درخواست پرداخت کنید.'}).then(()=>json({ok:true}));
      await env.DB.prepare('UPDATE payments SET bale_chat_id=? WHERE id=?').bind(String(cid),p.id).run();
      const amount=Number(p.amount)*10;
      const inv=await baleApi(env,'sendInvoice',{chat_id:cid,title:'اشتراک همیار',description:`اشتراک ${Number(env.SUBSCRIPTION_DAYS||30)} روزه همیار`,payload:ref,provider_token:env.BALE_PROVIDER_TOKEN,currency:'IRR',prices:[{label:'اشتراک همیار',amount}],is_flexible:false});
      if(!inv.ok)await baleApi(env,'sendMessage',{chat_id:cid,text:'ساخت فاکتور پرداخت ناموفق بود. لطفاً بعداً دوباره تلاش کنید.'});
      return json({ok:true,invoice:!!inv.ok});
    }
    if(txt.startsWith('/start'))return baleApi(env,'sendMessage',{chat_id:cid,text:'سلام! برای خرید اشتراک، ابتدا از ربات همیار در سروش درخواست پرداخت با بله را ثبت کنید و سپس از لینک پرداخت وارد این بازو شوید.'}).then(()=>json({ok:true}));
  }
  return json({ok:true});
}
async function setupBale(req,env,url){
  const key=req.headers.get('X-Admin-Key')||url.searchParams.get('key');
  if(!env.ADMIN_DASHBOARD_KEY||key!==env.ADMIN_DASHBOARD_KEY)return json({error:'دسترسی غیرمجاز'},401);
  if(!env.BALE_BOT_TOKEN||!env.BALE_WEBHOOK_SECRET||!env.BALE_PROVIDER_TOKEN)return json({error:'BALE_BOT_TOKEN، BALE_PROVIDER_TOKEN و BALE_WEBHOOK_SECRET را ابتدا در Secrets تنظیم کنید.'},400);
  if(!/^[A-Za-z0-9_-]{24,128}$/.test(env.BALE_WEBHOOK_SECRET))return json({error:'BALE_WEBHOOK_SECRET باید حداقل ۲۴ نویسه معتبر داشته باشد.'},400);
  const hook=`${url.origin}/bale-webhook/${env.BALE_WEBHOOK_SECRET}`;
  const r=await baleApi(env,'setWebhook',{url:hook});
  await env.DB.prepare(UPSERT_SETTING).bind('bale_webhook_active',r.ok?'1':'0').run();
  return json({ok:!!r.ok,webhook_url:hook.replace(/\/bale-webhook\/.+$/,'/bale-webhook/***'),result:r});
}
async function revenuePanel(env,cid,mid){
  const u=await user(env,cid);
  if(!u?.revenue_terms_accepted_at){
    const text='💰 به بخش درآمدزایی همیار خوش آمدید!\n\nبا دعوت دوستان به همیار می‌توانید اعتبار هدیه دریافت کنید.\n\n📌 شرایط و قوانین\n۱) لینک دعوت فقط پس از داشتن اشتراک فعال نمایش داده می‌شود.\n۲) دعوت زمانی موفق محسوب می‌شود که فرد دعوت‌شده با لینک اختصاصی شما ثبت‌نام کند و خرید اشتراک او با موفقیت تأیید شود.\n۳) اعتبار پس از تأیید پرداخت به حساب شما افزوده می‌شود.\n۴) حداقل مبلغ درخواست تسویه ۱۰۰٬۰۰۰ تومان است.\n۵) درخواست تسویه پس از بررسی مدیر انجام می‌شود و ثبت درخواست به‌معنای پرداخت قطعی نیست.\n۶) کاربران زیر ۱۸ سال برای تسویه باید با اطلاع و اجازه ولی قانونی اقدام کنند.\n۷) استفاده از دعوت‌نامه‌های جعلی، ثبت‌نام تکراری یا سوءاستفاده موجب لغو اعتبار می‌شود.\n\nبا انتخاب «می‌پذیرم» تأیید می‌کنید شرایط را خوانده‌اید.';
    const buttons=[[btn('✅ شرایط را می‌پذیرم','rev:accept')],[btn('❌ فعلاً نمی‌پذیرم','rev:decline')],[btn('🏠 منوی اصلی','m:home')]];
    return mid?edit(env,cid,mid,text,buttons):inline(env,cid,text,buttons);
  }
  if(!(await active(env,cid))){
    const text='🔒 برای فعال شدن پنل درآمدزایی، باید اشتراک فعال داشته باشید.\n\nپس از خرید اشتراک، دوباره وارد بخش درآمدزایی شوید.';
    const buttons=[[btn('💳 خرید اشتراک','m:payment')],[btn('🏠 منوی اصلی','m:home')]];
    return mid?edit(env,cid,mid,text,buttons):inline(env,cid,text,buttons);
  }
  const code=await ensureReferralCode(env,cid);
  const balance=await env.DB.prepare('SELECT COALESCE(referral_credit,0) AS credit FROM users WHERE chat_id=?').bind(String(cid)).first();
  const stats=await env.DB.prepare('SELECT COUNT(*) total,COALESCE(SUM(purchased),0) bought FROM referrals WHERE inviter_id=?').bind(String(cid)).first();
  const link=`https://splus.ir/${env.BOT_USERNAME||'hamyarr_bot'}?start=ref_${code}`;
  const credit=Number(balance?.credit||0),total=Number(stats?.total||0),bought=Number(stats?.bought||0);
  const text=`💰 پنل درآمدزایی همیار\n\n💳 اعتبار قابل تسویه\n${credit.toLocaleString('fa-IR')} تومان\n\n👥 آمار دعوت‌ها\nدعوت‌شده: ${total.toLocaleString('fa-IR')} نفر\nخریدار اشتراک: ${bought.toLocaleString('fa-IR')} نفر\n\n🔑 کد دعوت اختصاصی شما\n${code}\n\n🔗 لینک دعوت\n${link}\n\nحداقل درخواست تسویه: ${Number(env.MIN_WITHDRAW||100000).toLocaleString('fa-IR')} تومان`;
  const buttons=[[btn('💸 درخواست تسویه','m:withdraw')],[btn('🔄 به‌روزرسانی اعتبار','m:invite')],[btn('🏠 منوی اصلی','m:home')]];
  return mid?edit(env,cid,mid,text,buttons):inline(env,cid,text,buttons);
}
async function examDistinct(env,field,filters={}){
  const allowed=['grade','subject','chapter','section'];if(!allowed.includes(field))throw Error('فیلتر نامعتبر است.');
  const clauses=[],values=[];for(const f of allowed){if(f===field)break;
    // بازه فصل (chapter_range) نیز باید روی فهرست بخش‌ها اعمال شود؛ مقایسه پس از TRIM انجام می‌شود.
    if(f==='chapter'&&Array.isArray(filters.chapter_range)&&filters.chapter_range.length){clauses.push(`TRIM(chapter) IN (${filters.chapter_range.map(()=>'?').join(',')})`);values.push(...filters.chapter_range.map(examKey));continue}
    const v=examKey(filters[f]);if(v){clauses.push(`TRIM(${f})=?`);values.push(v)}}
  const sql=`SELECT DISTINCT TRIM(${field}) AS value FROM quiz_questions ${clauses.length?'WHERE '+clauses.join(' AND '):''} ORDER BY TRIM(${field})`;
  const r=await env.DB.prepare(sql).bind(...values).all();const list=(r.results||[]).map(x=>String(x.value??'')).filter(Boolean);
  // فصل‌ها باید مرتب‌سازی طبیعی شوند (فصل ۲ قبل از فصل ۱۰)، نه ترتیب بایتی SQLite.
  return field==='chapter'?sortChapters(list):list;
}
// سؤال‌های تکراری بانک (مثلاً بارگذاری دوباره یک فایل) نباید دوبار در یک آزمون بیایند.
function uniqueQuestions(rows){const seen=new Set(),out=[];for(const q of rows){const key=[q.question,q.option1,q.option2,q.option3,q.option4].map(x=>String(x||'').replace(/\s+/g,' ').trim()).join('\u0001');if(seen.has(key))continue;seen.add(key);out.push(q)}return out}
// یکسان‌سازی متن‌های اکسل؛ فاصله انتهایی، نیم‌فاصله و تفاوت حروف عربی/فارسی
// نباید باعث شود گزینه‌ای که کاربر انتخاب کرده در مرحله ساخت محدوده پیدا نشود.
function examKey(value){return String(value??'').normalize('NFKC').replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\u0640]/g,'').replace(/[\u200c\u200f\ufeff]/g,' ').replace(/\s+/g,' ').trim();}
// خواندن جفت‌های فصل/بخش از بانک و تطبیق متن در JavaScript؛
// مقایسه مستقیم SQLite در برابر نیم‌فاصله، ي/ی، ك/ک و نویسه‌های نامرئی قابل اتکا نیست.
async function examScopePairs(env,p){
 const r=await env.DB.prepare("SELECT grade,subject,chapter,COALESCE(section,'') AS section,MIN(id) AS first_id FROM quiz_questions GROUP BY grade,subject,chapter,COALESCE(section,'') ORDER BY first_id").all();
 const g=examKey(p.grade),s=examKey(p.subject);
 return (r.results||[])
  .filter(x=>examKey(x.grade)===g&&examKey(x.subject)===s)
  .map(x=>({chapter:String(x.chapter??''),section:String(x.section??''),first_id:Number(x.first_id||0)}))
  .filter(x=>x.chapter);
}
async function examSections(env,p,chapter){
 const rows=await examScopePairs(env,p),seen=new Set(),out=[];
 for(const x of rows){if(examKey(x.chapter)!==examKey(chapter))continue;const k=examKey(x.section);if(seen.has(k))continue;seen.add(k);out.push(x.section.trim());}
 return out;
}
async function examRangePairs(env,p){
 const rows=await examScopePairs(env,p);
 const chapters=sortChapters([...new Set(rows.map(x=>x.chapter))]),pairs=[];
 for(const chapter of chapters){const sections=rows.filter(x=>examKey(x.chapter)===examKey(chapter)).sort((a,b)=>a.first_id-b.first_id);for(const item of sections)pairs.push({chapter:item.chapter,section:item.section});}
 const findPair=(chapter,section)=>pairs.findIndex(x=>examKey(x.chapter)===examKey(chapter)&&examKey(x.section)===examKey(section));
 const start=findPair(p.chapter_start,p.section_start),end=findPair(p.chapter_end,p.section_end);
 if(start<0||end<0||end<start){
  const chaptersFound=[...new Set(rows.map(x=>x.chapter))].join('، ')||'هیچ فصلی';
  throw Error(`محدوده انتخاب‌شده در بانک سؤال پیدا نشد. شروع: «${p.chapter_start||'—'} / ${p.section_start||'—'}»؛ پایان: «${p.chapter_end||'—'} / ${p.section_end||'—'}». پایه/درس: «${p.grade||'—'} / ${p.subject||'—'}». فصل‌های ثبت‌شده برای این درس: ${chaptersFound}.`);
 }
 return pairs.slice(start,end+1);
}
function addExamPairFilter(where,args,pairs){if(!Array.isArray(pairs)||!pairs.length)return;where.push('('+pairs.map(()=>'(chapter=? AND section=?)').join(' OR ')+')');for(const x of pairs)args.push(x.chapter,x.section);}
async function examShow(env,cid,mid,title,stage,options,payload){
  if(!options.length){await clearState(env,cid);return send(env,cid,'برای این محدوده هنوز سؤالی در بانک همیار ثبت نشده است. لطفاً محدوده دیگری انتخاب کنید.');}
  await state(env,cid,'exam_flow',{...payload,stage,options});
  const buttons=options.map((o,i)=>[btn(o.label,`ex:${stage}:${i}`)]);buttons.push([btn('❌ لغو آزمون','m:home')]);
  return mid?edit(env,cid,mid,title,buttons):inline(env,cid,title,buttons);
}
async function examStart(env,cid,mid,teacherFormat=''){
  const initial=teacherFormat?{output_format:teacherFormat}:{};const u=await user(env,cid);if(u?.user_type==='student'){const grades=[];for(const g of GRADES)if(await gradeActive(env,cid,g))grades.push(g);if(!grades.length)return requireSub(env,cid,mid);if(grades.length>1)return examShow(env,cid,mid,'🧪 ساخت آزمون\n\nپایه موردنظر را انتخاب کنید:','grade',grades.map(value=>({value,label:value})),initial);const grade=grades[0],subjects=await examDistinct(env,'subject',{grade});return examShow(env,cid,mid,`🧪 ساخت آزمون پایه ${grade}\n\nدرس موردنظر را انتخاب کنید:`,'subject',subjects.map(value=>({value,label:value})),{...initial,grade});}const grades=await examDistinct(env,'grade');return examShow(env,cid,mid,'🧪 ساخت آزمون همیار\n\nپایه تحصیلی را انتخاب کنید:','grade',grades.map(value=>({value,label:value})),initial);}
async function examGenerateForStudent(env,cid,p,count,duration){
  count=Number(count);duration=Number(duration);if(!Number.isInteger(count)||count<1||count>20)throw Error('تعداد سؤال باید بین ۱ تا ۲۰ باشد.');const u=await user(env,cid);const isTeacher=u?.user_type==='teacher';const printMode=isTeacher&&p.output_format==='print';if(!printMode&&(!Number.isInteger(duration)||duration<1||duration>300))throw Error('زمان آزمون معتبر نیست.');
  const fields=['grade','subject','difficulty'],clauses=[],values=[];for(const f of fields){const v=String(p[f]||'').trim();if(v){clauses.push(`${f}=?`);values.push(v)}}
  const range=Array.isArray(p.chapter_range)?p.chapter_range:[];
  if(!clauses.some(x=>x.startsWith('grade='))||!clauses.some(x=>x.startsWith('subject=')))throw Error('محدوده آزمون ناقص است.');
  // بازه فصل/بخش را در JS فیلتر می‌کنیم تا برای بانک‌های بزرگ، SQL از سقف متغیرهای D1 عبور نکند.
  const result=await env.DB.prepare(`SELECT id,grade,subject,chapter,section,difficulty,question,option1,option2,option3,option4,correct_option,explanation FROM quiz_questions WHERE ${clauses.join(' AND ')}`).bind(...values).all();
  let candidateRows=result.results||[];if(Array.isArray(p.range_pairs)&&p.range_pairs.length){const pairSet=new Set(p.range_pairs.map(x=>examKey(x.chapter)+'\u0001'+examKey(x.section)));candidateRows=candidateRows.filter(x=>pairSet.has(examKey(x.chapter)+'\u0001'+examKey(x.section)));}else if(range.length){const rangeSet=new Set(range.map(examKey));candidateRows=candidateRows.filter(x=>rangeSet.has(examKey(x.chapter)));}else if(p.chapter){candidateRows=candidateRows.filter(x=>examKey(x.chapter)===examKey(p.chapter));}
  const pool=uniqueQuestions(candidateRows);
  if(pool.length<count){const opts=[...new Set([Math.min(5,pool.length),Math.min(10,pool.length),Math.min(15,pool.length),Math.min(20,pool.length)])].filter(n=>n>0);await examShow(env,cid,null,`در این بازه فقط ${pool.length} سؤال موجود است؛ تعداد دیگری انتخاب کنید:`,'count',opts.map(n=>({value:n,label:`${n} سؤال`})),{...p,available:pool.length,duration_minutes:duration});return;}
  const date=faDate(new Date());const quota=await env.DB.prepare("INSERT INTO daily_exam_usage(chat_id,usage_date,exam_count) VALUES(?,?,1) ON CONFLICT(chat_id,usage_date) DO UPDATE SET exam_count=exam_count+1 WHERE exam_count<10").bind(String(cid),date).run();if(!(quota.meta?.changes>0)){const used=await env.DB.prepare('SELECT exam_count FROM daily_exam_usage WHERE chat_id=? AND usage_date=?').bind(String(cid),date).first();throw Error(`سهمیه روزانه شما تکمیل شده است (${Number(used?.exam_count||10)} از ۱۰ آزمون). فردا دوباره تلاش کنید.`)}
  try{
    const history=await env.DB.prepare('SELECT question_id FROM exam_question_history WHERE chat_id=? ORDER BY used_at DESC LIMIT 500').bind(String(cid)).all();const used=new Set((history.results||[]).map(x=>Number(x.question_id)));const fresh=pool.filter(q=>!used.has(Number(q.id)));const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};shuffle(fresh);const fallback=shuffle(pool.filter(q=>used.has(Number(q.id))));const chosen=fresh.slice(0,count);if(chosen.length<count)chosen.push(...fallback.slice(0,count-chosen.length));if(chosen.length!==count)throw Error(`تعداد نهایی سؤال‌ها دقیق نیست: ${chosen.length} از ${count}`);
    // meta فقط فیلدهای لازم صفحه را دارد؛ قبلاً کل state ربات (از جمله فهرست دکمه‌ها: options) داخل فایل HTML ریخته می‌شد.
    const rangeList=Array.isArray(p.chapter_range)?p.chapter_range:[],chapterLabel=p.chapter_start?`${p.chapter_start} / ${p.section_start||'ابتدا'} تا ${p.chapter_end} / ${p.section_end||'انتها'}`:(rangeList.length>1?`${rangeList[0]} تا ${rangeList.at(-1)}`:(rangeList[0]||p.chapter||''));
    const meta={grade:p.grade||'',subject:p.subject||'',chapter:chapterLabel,section:p.section||'',difficulty:p.difficulty||'',chapter_range:rangeList,duration_minutes:duration,chat_id:String(cid)};
    if(printMode){const stamp=Date.now();const qbytes=new TextEncoder().encode(buildTeacherPrintHtml(chosen,meta,false));const abytes=new TextEncoder().encode(buildTeacherPrintHtml(chosen,meta,true));await sendBinaryDocument(env,cid,qbytes,`hamyar-questions-${stamp}.html`,`🖨 فایل ۱ از ۲: برگه سؤالات | ${p.grade} ـ ${p.subject} | ${count} سؤال`);await sendBinaryDocument(env,cid,abytes,`hamyar-answer-key-${stamp}.html`,`🗝 فایل ۲ از ۲: پاسخ‌نامه معلم | ${p.grade} ـ ${p.subject}`);}else{const html=buildOfflineExamHtml(chosen,meta);await sendBinaryDocument(env,cid,new TextEncoder().encode(html),`hamyar-exam-${Date.now()}.html`,`🧪 آزمون HTML آماده شد\n📚 ${p.grade} | ${p.subject}\n📝 ${count} سؤال | ⏱ ${duration} دقیقه\nساخته‌شده توسط همیار بات`);}
    // تاریخچه فقط پس از ارسال موفق ثبت می‌شود (قبلاً اگر ارسال فایل شکست می‌خورد، سؤال‌هایی که دانش‌آموز هرگز دریافت نکرده بود «مصرف‌شده» حساب می‌شدند) و به‌صورت یک batch انجام می‌شود تا سقف تعداد کوئری D1 پر نشود.
    try{const usedAt=now(),stmts=chosen.map(q=>env.DB.prepare('INSERT OR REPLACE INTO exam_question_history(chat_id,question_id,used_at) VALUES(?,?,?)').bind(String(cid),Number(q.id),usedAt));stmts.push(env.DB.prepare('DELETE FROM exam_question_history WHERE chat_id=? AND rowid NOT IN (SELECT rowid FROM exam_question_history WHERE chat_id=? ORDER BY used_at DESC LIMIT 500)').bind(String(cid),String(cid)));await env.DB.batch(stmts)}catch(historyError){await log(env,cid,'exam_history_error',String(historyError),'error')}
    await log(env,cid,'student_exam_sent',`grade=${p.grade}; subject=${p.subject}; count=${chosen.length}; requested=${count}; duration=${duration}; teacher=${u?.user_type==='teacher'}`);await clearState(env,cid);
  }catch(e){await env.DB.prepare('UPDATE daily_exam_usage SET exam_count=MAX(0,exam_count-1) WHERE chat_id=? AND usage_date=?').bind(String(cid),date).run();throw e;}
}

async function handleExamCallback(env,cid,mid,data){
  const st=await getState(env,cid);if(st.action!=='exam_flow')return send(env,cid,'مرحله ساخت آزمون منقضی شده است. از منوی همیار دوباره شروع کنید.');
  const p=st.payload||{},parts=data.split(':'),stage=parts[1],idx=Number(parts[2]);
  // جلوگیری از کلیک روی دکمه‌های مرحله قبلی؛ callbackهای قدیمی نباید payload مرحله جدید را خراب کنند.
  if(p.stage&&p.stage!==stage){await log(env,cid,'exam_stale_callback',`callback_stage=${stage}; current_stage=${p.stage}`,'warning');return send(env,cid,'این دکمه مربوط به مرحله قبلی است. لطفاً آخرین پیام ساخت آزمون را انتخاب کنید.');}
  if(!Number.isInteger(idx)||idx<0||!Array.isArray(p.options)||idx>=p.options.length)return send(env,cid,'انتخاب نامعتبر است؛ لطفاً دوباره از منوی آزمون شروع کنید.');
  const selected=p.options[idx];
  if(stage==='grade'){
    p.grade=selected.value;const subjects=await examDistinct(env,'subject',p);
    return examShow(env,cid,mid,`پایه ${p.grade} انتخاب شد.\n\nدرس موردنظر را انتخاب کنید:`,'subject',subjects.map(value=>({value,label:value})),p);
  }
  if(stage==='subject'){p.subject=selected.value;const chapters=sortChapters(await examDistinct(env,'chapter',p));if(!chapters.length)return send(env,cid,'برای این درس فصلی در بانک سؤال ثبت نشده است.');return examShow(env,cid,mid,`درس ${p.subject}\n\n۱) فصل ابتدای محدوده را انتخاب کنید:`,'chapter_start',chapters.map(value=>({value,label:value})),p);}
  if(stage==='chapter_start'){p.chapter_start=selected.value;const sections=await examSections(env,p,p.chapter_start);if(!sections.length)return send(env,cid,`برای فصل «${p.chapter_start}» هیچ زیرمجموعه‌ای در بانک سؤال ثبت نشده است. فایل اکسل را بررسی کنید یا فصل دیگری انتخاب کنید.`);return examShow(env,cid,mid,`۲) زیرمجموعه آغازین فصل ${p.chapter_start} را انتخاب کنید:`,'section_start',[...sections.map(value=>({value,label:value||'بدون زیرمجموعه'}))],p);}
  if(stage==='section_start'){p.section_start=selected.value;const chapters=sortChapters(await examDistinct(env,'chapter',p));const startIndex=chapters.indexOf(p.chapter_start);return examShow(env,cid,mid,'۳) فصل انتهای محدوده را انتخاب کنید:','chapter_end',chapters.slice(startIndex).map(value=>({value,label:value})),p);}
  if(stage==='chapter_end'){p.chapter_end=selected.value;const sections=await examSections(env,p,p.chapter_end);if(!sections.length)return send(env,cid,`برای فصل «${p.chapter_end}» هیچ زیرمجموعه‌ای در بانک سؤال ثبت نشده است. فایل اکسل را بررسی کنید یا فصل دیگری انتخاب کنید.`);const startSame=p.chapter_end===p.chapter_start;if(startSame){const startSections=await examSections(env,p,p.chapter_start);const si=startSections.indexOf(p.section_start);const choices=sections.slice(Math.max(0,si));return examShow(env,cid,mid,`۴) زیرمجموعه پایانی فصل ${p.chapter_end} را انتخاب کنید:`,'section_end',choices.map(value=>({value,label:value||'بدون زیرمجموعه'})),p);}return examShow(env,cid,mid,`۴) زیرمجموعه پایانی فصل ${p.chapter_end} را انتخاب کنید:`,'section_end',sections.map(value=>({value,label:value||'بدون زیرمجموعه'})),p);}
  if(stage==='section_end'){
    p.section_end=selected.value;try{p.range_pairs=await examRangePairs(env,p);}catch(e){return send(env,cid,e.message||'محدوده معتبر نیست.');}p.chapter_range=[...new Set(p.range_pairs.map(x=>x.chapter))];
    const levels=[{value:'',label:'همه سطح‌ها'},{value:'آسان',label:'آسان'},{value:'متوسط',label:'متوسط'},{value:'سخت',label:'سخت'}];
    return examShow(env,cid,mid,'سطح دشواری آزمون را انتخاب کنید:','difficulty',levels,p);
  }
  if(stage==='difficulty'){
    p.difficulty=selected.value;
    const filters=['grade','subject','difficulty'],where=[],args=[];for(const f of filters){if(p[f]){where.push(`${f}=?`);args.push(p[f])}}
    // شمارش بر اساس همان فیلتر JS انجام می‌شود؛ از ساخت OR بزرگ و عبور از سقف متغیرهای SQLite جلوگیری می‌کند.
    const countRows=await env.DB.prepare(`SELECT id,chapter,section,question,option1,option2,option3,option4 FROM quiz_questions WHERE ${where.join(' AND ')}`).bind(...args).all();
    let countCandidates=countRows.results||[];if(Array.isArray(p.range_pairs)&&p.range_pairs.length){const pairSet=new Set(p.range_pairs.map(x=>examKey(x.chapter)+'\u0001'+examKey(x.section)));countCandidates=countCandidates.filter(x=>pairSet.has(examKey(x.chapter)+'\u0001'+examKey(x.section)));}else if(Array.isArray(p.chapter_range)&&p.chapter_range.length){const chapterSet=new Set(p.chapter_range.map(examKey));countCandidates=countCandidates.filter(x=>chapterSet.has(examKey(x.chapter)));}
    const available=uniqueQuestions(countCandidates).length;if(!available){await clearState(env,cid);return send(env,cid,'در این محدوده سؤالی با این سطح دشواری ثبت نشده است. دوباره آزمون را با سطح دیگری بسازید.');}
    const counts=[5,10,15,20].filter(n=>n<=available);if(available<5)counts.push(available);
    p.available=available;
    return examShow(env,cid,mid,`تعداد سؤال را انتخاب کنید.\n\nسؤال موجود در این محدوده: ${available}`,'count',counts.sort((a,b)=>a-b).map(n=>({value:n,label:`${n} سؤال`})),p);
  }
  if(stage==='count'){
    p.count=Number(selected.value);if(!Number.isInteger(p.count)||p.count<1||p.count>20)return send(env,cid,'تعداد سؤال نامعتبر است.');
    const who=await user(env,cid);
    if(who?.user_type==='teacher'&&!p.output_format)return examShow(env,cid,mid,'نوع خروجی آزمون را انتخاب کنید:','format',[{value:'print',label:'🖨 آزمون چاپی (دو فایل)'},{value:'html',label:'💻 آزمون HTML تعاملی'}],p);
    if(who?.user_type==='teacher'&&p.output_format==='print'){await send(env,cid,'🖨 در حال آماده‌سازی دو فایل چاپی...');try{return await examGenerateForStudent(env,cid,p,Number(p.count),0)}catch(e){await clearState(env,cid);return send(env,cid,'ساخت آزمون چاپی ناموفق بود: '+String(e.message||e).slice(0,180));}}
    const durations=[10,15,20,30,45,60];return examShow(env,cid,mid,`تعداد ${p.count} سؤال انتخاب شد.\n\nمدت آزمون را انتخاب کنید:`,'duration',durations.map(n=>({value:n,label:`${n} دقیقه`})),p);
  }
  if(stage==='format'){
    p.output_format=selected.value;
    if(selected.value==='print'){await send(env,cid,'🖨 در حال آماده‌سازی دو فایل چاپی...');try{return await examGenerateForStudent(env,cid,p,Number(p.count),0)}catch(e){await clearState(env,cid);return send(env,cid,'ساخت آزمون چاپی ناموفق بود: '+String(e.message||e).slice(0,180));}}
    const durations=[10,15,20,30,45,60];return examShow(env,cid,mid,'مدت آزمون HTML را انتخاب کنید:','duration',durations.map(n=>({value:n,label:`${n} دقیقه`})),p);
  }
  if(stage==='duration'){
    const duration=Number(selected.value),count=Number(p.count);await send(env,cid,'⏳ در حال آماده‌سازی آزمون شما...');
    try{return await examGenerateForStudent(env,cid,p,count,duration)}catch(e){await log(env,cid,'student_exam_error',String(e),'error');await clearState(env,cid);return send(env,cid,'ساخت یا ارسال فایل آزمون با خطا روبه‌رو شد: '+String(e.message||e).slice(0,220));}
  }
  return send(env,cid,'مرحله ناشناخته است.');
}

async function handleCallback(env,cb){let m=cb.message||{},cid=m.chat?.id,mid=m.message_id,data=cb.data||'';if(!cid)return;if(!cb.__acknowledged)bg(env,api(env,'answerCallbackQuery',{callback_query_id:cb.id}));log(env,cid,'callback',data);let u=await user(env,cid),admin=await isAdmin(env,cid),reviewAction=data==='a:payments'||data.startsWith('a:payok:')||data.startsWith('a:payno:'),payReviewer=admin||(reviewAction&&await canReviewPayments(env,cid));if(u?.is_blocked&&!admin)return send(env,cid,'⛔ دسترسی حساب شما محدود شده است.');if(data.startsWith('reg:type:')){let kind=data.split(':')[2];if(!['student','teacher','free'].includes(kind))return;await env.DB.prepare('UPDATE users SET user_type=?,grade=?,field=?,is_approved=1,role_selected=1 WHERE chat_id=?').bind(kind,kind==='student'?'':'','',String(cid)).run();if(kind==='student'){await edit(env,cid,mid,'پایه تحصیلی خود را انتخاب کنید:',GRADES.map(g=>[btn(g,'reg:grade:'+g)]))}else await menu(env,cid,mid);return}if(data.startsWith('reg:grade:')){let g=data.slice(10);if(!GRADES.includes(g))return;await env.DB.prepare('UPDATE users SET grade=?,role_selected=1 WHERE chat_id=?').bind(g,String(cid)).run();await menu(env,cid,mid);return}if(!admin&&!payReviewer&&!authenticated(u))return start(env,cid,mid);
if(data==='m:exam'||data==='m:exam:print'||data==='m:exam:html'){if(!['student','teacher'].includes(u?.user_type))return send(env,cid,'این بخش مخصوص دانش‌آموز و معلم است.');if(u.user_type==='student'&&!((await Promise.all(GRADES.map(g=>gradeActive(env,cid,g)))).some(Boolean)))return requireSub(env,cid,mid);if(u.user_type==='teacher'&&!(await active(env,cid)))return requireSub(env,cid,mid);return examStart(env,cid,mid,data==='m:exam:print'?'print':data==='m:exam:html'?'html':'')}if(data.startsWith('ex:'))return handleExamCallback(env,cid,mid,data);if(data==='m:home'){await clearState(env,cid);return menu(env,cid,mid)}if(data==='m:payment')return paymentMenu(env,cid,mid);if(data==='p:buy'){const st=await getState(env,cid);if(st.action!=='purchase_select')return paymentMenu(env,cid,mid);const p=st.payload||{};let amount=p.purchase_type==='teacher'?369000:p.purchase_type==='grade'?(p.purchase_grade===u.grade?99000:69000):p.purchase_type==='grade_bundle'?String(p.purchase_grade||'').split('|').filter(g=>GRADES.includes(g)).length*69000:99000;const methodRow=await env.DB.prepare("SELECT value FROM bot_settings WHERE key='payment_method'").first();const method=methodRow?.value||'bale';if(method==='card'){const card=(await env.DB.prepare("SELECT value FROM bot_settings WHERE key='payment_card'").first())?.value||'';const holder=(await env.DB.prepare("SELECT value FROM bot_settings WHERE key='payment_holder'").first())?.value||'';if(!/^\d{16}$/.test(card)||!holder)return send(env,cid,'اطلاعات کارت‌به‌کارت هنوز توسط مدیر در پنل سایت تنظیم نشده است.');await state(env,cid,'receipt_wait',{amount,purchase_type:p.purchase_type,purchase_grade:p.purchase_grade||'',gateway:'manual'});return inline(env,cid,`💳 پرداخت کارت‌به‌کارت\nمبلغ: ${amount.toLocaleString('fa-IR')} تومان\nشماره کارت: ${card}\nبه نام: ${holder}\n\nپس از واریز، تصویر فیش یا PDF را همین‌جا ارسال کنید.`,[[btn('لغو','m:home')]]);}if(!env.BALE_BOT_USERNAME||!env.BALE_PROVIDER_TOKEN)return send(env,cid,'درگاه بله هنوز توسط مدیر پیکربندی نشده است.');const paymentRef=crypto.randomUUID().replace(/-/g,'');await env.DB.prepare("INSERT INTO payments(chat_id,amount,status,created_at,receipt_type,gateway,payment_ref,purchase_type,purchase_grade) VALUES(?,?,'pending',?,'invoice','bale',?,?,?)").bind(String(cid),amount,now(),paymentRef,p.purchase_type,p.purchase_grade||null).run();const link=`https://ble.ir/${env.BALE_BOT_USERNAME}?start=pay_${paymentRef}`;return inline(env,cid,`پرداخت اشتراک همیار\nنوع خرید: ${p.purchase_type==='teacher'?'معلم':p.purchase_type==='free'?'کاربر آزاد':p.purchase_type==='grade_bundle'?'پایه‌های '+String(p.purchase_grade||'').split('|').join(' و '):'پایه '+p.purchase_grade}\nمبلغ: ${amount.toLocaleString('fa-IR')} تومان (${(amount*10).toLocaleString('fa-IR')} ریال)`,[[{text:'باز کردن پرداخت در بله',url:link}],[btn('↩️ بازگشت','m:payment')]]);}

if(data==='p:receipt'){await state(env,cid,'receipt_wait');return send(env,cid,'ارسال فیش دستی غیرفعال است؛ لطفاً از پرداخت کیف پول بله استفاده کنید.')}if(data==='m:profile'){let exp=await env.DB.prepare('SELECT expires_at,updated_at FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();const isActive=await active(env,cid);const expiry=exp?.expires_at?faDateTime(exp.expires_at):'—';const started=exp?.updated_at?faDateTime(exp.updated_at):'—';let text=`👤 پروفایل\nنام: ${u.first_name||'—'}\nنقش: ${u.user_type==='student'?'دانش‌آموز':u.user_type==='teacher'?'معلم':'کاربر آزاد'}\nپایه اصلی: ${u.grade||'—'}\nوضعیت اشتراک: ${isActive?'فعال':'غیرفعال'}\nتاریخ شروع/تمدید: ${started}\nتاریخ پایان: ${expiry}`;let buttons=[];if(u.user_type==='student'){const gs=await env.DB.prepare('SELECT grade,expires_at FROM grade_subscriptions WHERE chat_id=? AND is_active=1 ORDER BY grade').bind(String(cid)).all();const activeGrades=[];for(const g of GRADES)if(await gradeActive(env,cid,g))activeGrades.push(g);text+='\nپایه‌های دارای اشتراک فعال: '+(activeGrades.join('، ')||'هیچ‌کدام');if(!activeGrades.includes(u.grade))buttons.push([btn('خرید/تمدید پایه اصلی '+u.grade+' | ۹۹٬۰۰۰ تومان','profile:buyprimary')]);const unownedGrades=GRADES.filter(x=>x!==u.grade&&!activeGrades.includes(x));for(const g of unownedGrades)buttons.push([btn('خرید پایه '+g+' | ۶۹٬۰۰۰ تومان','profile:buygrade:'+g)]);if(unownedGrades.length>1)buttons.push([btn('🛒 خرید هر دو پایه دیگر | '+(unownedGrades.length*69000).toLocaleString('fa-IR')+' تومان','profile:buyall')]);}buttons.push([btn('🏠 منوی اصلی','m:home')]);return edit(env,cid,mid,text,buttons)}if(data.startsWith('profile:buygrade:')){if(u.user_type!=='student')return;const grade=data.slice('profile:buygrade:'.length);if(!GRADES.includes(grade)||grade===u.grade)return send(env,cid,'پایه انتخابی معتبر نیست.');await state(env,cid,'purchase_select',{purchase_type:'grade',purchase_grade:grade});return inline(env,cid,`خرید دسترسی پایه ${grade}\nمبلغ: ۶۹٬۰۰۰ تومان`,[[btn('ادامه و پرداخت','p:buy')],[btn('بازگشت به پروفایل','m:profile')]])}if(data==='profile:buyprimary'){if(u.user_type!=='student')return;await state(env,cid,'purchase_select',{purchase_type:'grade',purchase_grade:u.grade});return inline(env,cid,`خرید/تمدید پایه اصلی ${u.grade}\nمبلغ: ۹۹٬۰۰۰ تومان`,[[btn('ادامه و پرداخت','p:buy')],[btn('بازگشت به پروفایل','m:profile')]])}if(data==='profile:buyall'){if(u.user_type!=='student')return;const activeGrades=[];for(const g of GRADES)if(await gradeActive(env,cid,g))activeGrades.push(g);const grades=GRADES.filter(g=>g!==u.grade&&!activeGrades.includes(g));if(grades.length<2)return send(env,cid,'برای خرید هم‌زمان، دست‌کم دو پایه دیگر باید فاقد اشتراک فعال باشند.');await state(env,cid,'purchase_select',{purchase_type:'grade_bundle',purchase_grade:grades.join('|')});return inline(env,cid,`خرید هم‌زمان پایه‌های ${grades.join(' و ')}\nمبلغ: ${(grades.length*69000).toLocaleString('fa-IR')} تومان`,[[btn('ادامه و پرداخت','p:buy')],[btn('بازگشت به پروفایل','m:profile')]])}if(data==='m:motivation'){if(u?.user_type==='free')return send(env,cid,'حساب کاربر آزاد فقط به ابزارها دسترسی دارد.');return motivation(env,cid);}if(data==='m:tools'){if(!(await active(env,cid)))return requireSub(env,cid,mid);return showTools(env,cid,mid)}if(data==='m:lessons')return contentMenu(env,cid,mid,'note');if(data==='m:samples')return send(env,cid,'بخش نمونه‌سؤال فعلاً غیرفعال است.');if(data==='m:invite')return revenuePanel(env,cid,mid);if(data==='rev:accept'){await env.DB.prepare('UPDATE users SET revenue_terms_accepted_at=COALESCE(revenue_terms_accepted_at,?) WHERE chat_id=?').bind(now(),String(cid)).run();return revenuePanel(env,cid,mid)}if(data==='rev:decline')return edit(env,cid,mid,'شرایط درآمدزایی پذیرفته نشد. هر زمان خواستید می‌توانید دوباره وارد این بخش شوید.',[[btn('↩️ بازگشت به درآمدزایی','m:invite')],[btn('🏠 منوی اصلی','m:home')]]);if(data==='m:withdraw'){const revUser=await user(env,cid);if(!revUser?.revenue_terms_accepted_at)return revenuePanel(env,cid,mid);if(!(await active(env,cid)))return revenuePanel(env,cid,mid);const bal=await env.DB.prepare('SELECT COALESCE(referral_credit,0) credit FROM users WHERE chat_id=?').bind(String(cid)).first();const amount=Number(bal?.credit||0);if(amount<Number(env.MIN_WITHDRAW||100000))return send(env,cid,`حداقل مبلغ درخواست تسویه ۱۰۰٬۰۰۰ تومان است.\nاعتبار فعلی شما: ${amount.toLocaleString('fa-IR')} تومان`);await state(env,cid,'withdraw_holder',{amount});return send(env,cid,`مبلغ قابل تسویه: ${amount.toLocaleString('fa-IR')} تومان\nابتدا نام و نام خانوادگی دارنده کارت را ارسال کنید. برای افراد زیر ۱۸ سال، اطلاعات کارت ولی قانونی با اجازه ایشان وارد شود:`)}

if(data.startsWith('student:grade:')){if(u?.user_type!=='student')return;const grade=data.slice('student:grade:'.length),st=await getState(env,cid);if(st.action!=='student_content_grade'||!st.payload.grades?.includes(grade))return send(env,cid,'انتخاب پایه معتبر نیست.');return showStudentSubjects(env,cid,mid,st.payload.kind,grade)}if(data.startsWith('teacher:grade:')){if(u?.user_type!=='teacher')return;const grade=data.slice('teacher:grade:'.length);if(!GRADES.includes(grade))return;const st=await getState(env,cid);if(st.action!=='teacher_content_grade')return;const kind=st.payload.kind;const rows=await env.DB.prepare('SELECT subject,MIN(subject_order) AS ord FROM notes WHERE kind=? AND grade=? GROUP BY subject ORDER BY ord,subject').bind(kind,grade).all();if(!rows.results.length)return send(env,cid,'برای این پایه هنوز محتوایی ثبت نشده است.');await state(env,cid,'nav_subject',{kind,grade,subjects:rows.results.map(x=>x.subject)});return edit(env,cid,mid,'درس موردنظر را انتخاب کنید:',rows.results.map((x,i)=>[btn(x.subject,`c:s:${kind}:${i}`)]))}if(data.startsWith('c:s:')){let [, ,kind,index]=data.split(':'),st=await getState(env,cid),subject=st.payload.subjects?.[Number(index)],grade=st.payload.grade||u.grade;if(!subject)return send(env,cid,'فهرست منقضی شده است؛ دوباره انتخاب کنید.');if(u.user_type==='student'&&!(await gradeActive(env,cid,grade)))return requireSub(env,cid,mid);if(u.user_type==='teacher'&&!(await active(env,cid)))return requireSub(env,cid,mid);let chapters=await env.DB.prepare('SELECT chapter,MIN(chapter_order) AS ord FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=? GROUP BY chapter ORDER BY ord,chapter').bind(kind,grade,u.field||'',subject).all();if(!chapters.results.length){let files=await env.DB.prepare('SELECT * FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=? ORDER BY display_order,id').bind(kind,grade,u.field||'',subject).all();await clearState(env,cid);return sendContent(env,cid,files.results)}const hasCustomOrder=chapters.results.some(x=>Number(x.ord||0)!==0);const ordered=hasCustomOrder?chapters.results.map(x=>x.chapter):sortChapters(chapters.results.map(x=>x.chapter));await state(env,cid,'nav_chapter',{kind,grade,subject,chapters:ordered});return edit(env,cid,mid,'فصل موردنظر را انتخاب کنید:',ordered.map((chapter,i)=>[btn('📖 '+chapter,`c:c:${i}`)]))}if(data.startsWith('c:c:')){let st=await getState(env,cid),chapter=st.payload.chapters?.[Number(data.split(':')[2])];if(!chapter)return send(env,cid,'فهرست منقضی شده است.');let grade=st.payload.grade||u.grade;if(u.user_type==='student'&&!(await gradeActive(env,cid,grade)))return requireSub(env,cid,mid);if(u.user_type==='teacher'&&!(await active(env,cid)))return requireSub(env,cid,mid);let files=await env.DB.prepare('SELECT * FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=? AND chapter=? ORDER BY display_order,id').bind(st.payload.kind,grade,u.field||'',st.payload.subject,chapter).all();await clearState(env,cid);return sendContent(env,cid,files.results)}
if(data.startsWith('t:')){if(!(await active(env,cid)))return requireSub(env,cid,mid);let a=data.slice(2);if(a==='done'){let st=await getState(env,cid);if(!['merge','img2pdf'].includes(st.action)||!st.payload.files?.length)return send(env,cid,'فایلی دریافت نشده است.');await state(env,cid,'processing',st.payload);return runProcessor(env,cid,st.action,st.payload)}if(['merge','img2pdf'].includes(a)){await state(env,cid,a,{files:[]});return inline(env,cid,'فایل‌ها را ارسال کنید؛ پس از پایان، دکمه پردازش را بزنید.',[[btn('✅ اتمام و پردازش','t:done')],[btn('❌ لغو','m:home')]])}if(a==='split'){await state(env,cid,'split_wait');return send(env,cid,'فایل PDF را ارسال کنید.')}if(a==='pdf2img'){await state(env,cid,'pdf2img_wait');return send(env,cid,`فایل PDF را ارسال کنید؛ سقف ${env.MAX_PDF_PAGES||300} صفحه.`)}if(a==='translate'){await state(env,cid,'translate_wait');return send(env,cid,'متن موردنظر برای ترجمه را ارسال کنید.')}}
if(data.startsWith('a:payok:')||data.startsWith('a:payno:')){
  if(!admin&&!payReviewer)return send(env,cid,'⛔ اجازه بررسی پرداخت را ندارید.');
  const id=Number(data.split(':')[2]);
  if(!Number.isSafeInteger(id)||id<=0)return send(env,cid,'شناسه پرداخت نامعتبر است.');
  const payment=await env.DB.prepare("SELECT * FROM payments WHERE id=? AND COALESCE(gateway,'manual')<>'bale'").bind(id).first();
  if(!payment||payment.status!=='pending')return send(env,cid,'این پرداخت قبلاً بررسی شده یا وجود ندارد.');
  const approved=data.startsWith('a:payok:');
  const reviewedAt=now();
  const token=crypto.randomUUID();
  if(!approved){
    const r=await env.DB.prepare("UPDATE payments SET status='rejected',reviewed_at=? WHERE id=? AND status='pending'").bind(reviewedAt,id).run();
    if(!(r.meta?.changes>0))return send(env,cid,'این پرداخت هم‌زمان بررسی شده است.');
    await log(env,cid,'payment_rejected',`payment_id=${id}; user=${payment.chat_id}`);
    await send(env,payment.chat_id,'پرداخت تأیید نشد.');
    return send(env,cid,'پرداخت رد شد.');
  }
  const configuredDays=Number(env.SUBSCRIPTION_DAYS||30);const days=Number.isFinite(configuredDays)?Math.max(1,Math.min(3650,Math.floor(configuredDays))):30;
  const isGrade=payment.purchase_type==='grade'&&payment.purchase_grade;const old=isGrade?await env.DB.prepare('SELECT expires_at FROM grade_subscriptions WHERE chat_id=? AND grade=? AND is_active=1').bind(String(payment.chat_id),String(payment.purchase_grade)).first():await env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=? AND is_active=1').bind(String(payment.chat_id)).first();const base=old?.expires_at&&Date.parse(old.expires_at)>Date.now()?Date.parse(old.expires_at):Date.now();const expiry=new Date(base+days*86400000).toISOString();
  const statements=[env.DB.prepare("UPDATE payments SET status='approved',reviewed_at=?,review_token=? WHERE id=? AND status='pending'").bind(reviewedAt,token,id)];
  if(isGrade)statements.push(env.DB.prepare("INSERT INTO grade_subscriptions(chat_id,grade,expires_at,is_active,created_at,updated_at) SELECT ?,?,?,1,?,? WHERE EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?) ON CONFLICT(chat_id,grade) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,updated_at=excluded.updated_at").bind(String(payment.chat_id),String(payment.purchase_grade),expiry,now(),now(),id,token));else statements.push(env.DB.prepare("INSERT INTO subscriptions(chat_id,expires_at,is_active,reminded_3d,updated_at) SELECT ?,?,1,0,? WHERE EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?) ON CONFLICT(chat_id) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,reminded_3d=0,updated_at=excluded.updated_at").bind(String(payment.chat_id),expiry,now(),id,token));
  statements.push(env.DB.prepare("UPDATE users SET referral_credit=referral_credit+(CASE WHEN user_type='teacher' THEN 100000 ELSE 50000 END) WHERE chat_id=(SELECT inviter_id FROM referrals WHERE invitee_id=? AND purchased=0 AND credited=0) AND EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?)").bind(String(payment.chat_id),id,token));statements.push(env.DB.prepare("UPDATE referrals SET purchased=1,credited=1 WHERE invitee_id=? AND purchased=0 AND EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?)").bind(String(payment.chat_id),id,token));const result=await env.DB.batch(statements);
  if(!(result?.[0]?.meta?.changes>0))return send(env,cid,'این پرداخت هم‌زمان توسط مدیر دیگری بررسی شده است.');
  await log(env,cid,'payment_approved',`payment_id=${id}; user=${payment.chat_id}`);
  await send(env,payment.chat_id,'✅ پرداخت تأیید شد؛ اشتراک شما فعال شد.');
  await menu(env,payment.chat_id);
  return send(env,cid,'پرداخت تأیید و اشتراک فعال شد.');
}
if(data==='a:payments'&&(admin||payReviewer)){
  const pending=await env.DB.prepare("SELECT p.*,u.first_name FROM payments p LEFT JOIN users u USING(chat_id) WHERE p.status='pending' AND COALESCE(p.gateway,'manual')<>'bale' ORDER BY p.id LIMIT 30").all();
  if(!pending.results.length)return send(env,cid,'پرداخت در انتظار بررسی وجود ندارد.');
  for(const item of pending.results){
    await inline(env,cid,`فیش #${item.id} | ${item.first_name||''} (${item.chat_id}) | ${item.amount} تومان`,[[btn('تأیید','a:payok:'+item.id),btn('رد','a:payno:'+item.id)]]);
    if(item.receipt_file_id)await api(env,item.receipt_type==='document'?'sendDocument':'sendPhoto',{chat_id:cid,[item.receipt_type==='document'?'document':'photo']:item.receipt_file_id});
  }
  return;
}
if(admin&&data.startsWith('a:withdrawok:')){const id=Number(data.split(':')[2]);const w=await env.DB.prepare("SELECT chat_id FROM withdrawals WHERE id=? AND status='pending'").bind(id).first();if(!w)return send(env,cid,'درخواست قبلاً بررسی شده است.');const r=await env.DB.prepare("UPDATE withdrawals SET status='paid',reviewed_at=? WHERE id=? AND status='pending'").bind(now(),id).run();if(r.meta?.changes>0)await send(env,w.chat_id,'✅ درخواست تسویه شما توسط مدیر تأیید و به‌عنوان پرداخت‌شده ثبت شد.');return send(env,cid,r.meta?.changes?'تسویه به‌عنوان انجام‌شده ثبت شد.':'درخواست قبلاً بررسی شده است.')}
if(admin&&data.startsWith('a:withdrawno:')){const id=Number(data.split(':')[2]);const w=await env.DB.prepare("SELECT * FROM withdrawals WHERE id=? AND status='pending'").bind(id).first();if(!w)return send(env,cid,'درخواست قبلاً بررسی شده است.');const r=await env.DB.prepare("UPDATE withdrawals SET status='rejected',reviewed_at=? WHERE id=? AND status='pending'").bind(now(),id).run();if(r.meta?.changes>0){await env.DB.prepare("UPDATE users SET referral_credit=referral_credit+? WHERE chat_id=?").bind(w.amount,w.chat_id).run();await send(env,w.chat_id,'درخواست تسویه رد شد و اعتبار به کیف پول شما بازگشت.')}return send(env,cid,'درخواست رد شد.')}
if(admin){if(data==='a:users'){const r=await env.DB.prepare("SELECT chat_id,first_name FROM users ORDER BY created_at DESC LIMIT 30").all();return edit(env,cid,mid,'کاربر موردنظر را انتخاب کنید:',r.results.map(x=>[btn(`${x.first_name||'بدون نام'} | ${x.chat_id}`,'a:user:'+x.chat_id)]))}
if(data.startsWith('a:user:')){const target=data.slice(7),r=await env.DB.prepare("SELECT u.*,s.expires_at,s.is_active FROM users u LEFT JOIN subscriptions s USING(chat_id) WHERE u.chat_id=?").bind(target).first();if(!r)return send(env,cid,'کاربر پیدا نشد.');return edit(env,cid,mid,`کاربر: ${r.first_name||'—'}\nشناسه: ${target}\nپایه: ${r.grade||'—'}\nاشتراک: ${r.is_active&&r.expires_at?'فعال':'غیرفعال'}\nاعتبار: ${Number(r.referral_credit||0)} تومان`,[[btn('فعال‌سازی ۳۰ روزه','a:subon:'+target)],[btn('لغو اشتراک','a:suboff:'+target)],[btn('حذف اطلاعات کاربر','a:userdel:'+target)],[btn('↩️ بازگشت','a:users')]])}
if(data.startsWith('a:subon:')){const target=data.slice(8);await activate(env,target,30);return send(env,cid,'اشتراک کاربر برای ۳۰ روز فعال شد.')}
if(data.startsWith('a:suboff:')){const target=data.slice(9);await env.DB.batch([env.DB.prepare("UPDATE subscriptions SET is_active=0,updated_at=? WHERE chat_id=?").bind(now(),target),env.DB.prepare('UPDATE grade_subscriptions SET is_active=0,updated_at=? WHERE chat_id=?').bind(now(),target)]);return send(env,cid,'اشتراک کاربر لغو شد.')}
if(data.startsWith('a:userdel:')){const target=data.slice(10);await deleteUserData(env,target);return send(env,cid,'اطلاعات کاربر حذف شد.')}
if(data==='a:home')return adminMenu(env,cid,mid);if(data==='a:adddone'){let st=await getState(env,cid);if(st.action==='admin_file'){await clearState(env,cid);await send(env,cid,'✅ ثبت فایل‌ها به پایان رسید.');return adminMenu(env,cid)}return send(env,cid,'فرایند افزودن فایلی فعال نیست.')}if(data.startsWith('a:add:')){let kind=data.split(':')[2];if(!['note','sample'].includes(kind))return;await state(env,cid,'admin_grade',{kind});return edit(env,cid,mid,'پایه را انتخاب کنید:',GRADES.map(g=>[btn(g,'a:grade:'+g)]))}
if(data.startsWith('a:grade:')){let st=await getState(env,cid),grade=data.slice(8);if(st.action!=='admin_grade'||!GRADES.includes(grade))return;st.payload.grade=grade;st.payload.field='';return adminSubjectChoices(env,cid,mid,st.payload)}

if(data==='a:subject:new'){let st=await getState(env,cid);if(st.action!=='admin_subject_choice')return;await state(env,cid,'admin_subject',st.payload);return send(env,cid,'نام دسته / درس جدید را ارسال کنید:')}
if(data.startsWith('a:subject:existing:')){let st=await getState(env,cid),i=Number(data.split(':')[3]),subject=st.payload.subjects?.[i];if(st.action!=='admin_subject_choice'||!subject)return;st.payload.subject=subject;return adminChapterChoices(env,cid,mid,st.payload)}
if(data==='a:chapter:new'){let st=await getState(env,cid);if(st.action!=='admin_chapter_choice')return;await state(env,cid,'admin_chapter',st.payload);return send(env,cid,'نام فصل یا بخش جدید را ارسال کنید:')}
if(data.startsWith('a:chapter:existing:')){let st=await getState(env,cid),i=Number(data.split(':')[3]),chapter=st.payload.chapters?.[i];if(st.action!=='admin_chapter_choice'||!chapter)return;st.payload.chapter=chapter;return beginAdminFiles(env,cid,st.payload)}if(data==='a:manage')return edit(env,cid,mid,'مدیریت محتوا:',[[btn('درسنامه','a:manage:note')]]);if(data.startsWith('a:manage:')){await state(env,cid,'admin_manage_grade',{kind:data.split(':')[2]});return edit(env,cid,mid,'پایه:',GRADES.map(g=>[btn(g,'a:managegrade:'+g)]))}if(data.startsWith('a:managegrade:')){let st=await getState(env,cid),g=data.slice(14);let r=await env.DB.prepare('SELECT * FROM notes WHERE kind=? AND grade=? ORDER BY id DESC LIMIT 40').bind(st.payload.kind,g).all();return edit(env,cid,mid,'برای حذف انتخاب کنید:',r.results.map(n=>[btn(`${n.title} | ${n.subject}/${n.chapter}`,`a:del:${n.id}`)]))}if(data.startsWith('a:del:')){await env.DB.prepare('DELETE FROM notes WHERE id=?').bind(Number(data.slice(6))).run();await log(env,cid,'content_deleted',data.slice(6));return send(env,cid,'محتوا حذف شد.')}if(data==='a:stats'){let s=await stats(env);return send(env,cid,`کاربران: ${s.users}\nاشتراک فعال: ${s.active_subscriptions}\nپرداخت در انتظار: ${s.pending_payments}`)}if(data==='a:setpay'){await state(env,cid,'admin_pay_id_wait');return send(env,cid,'شناسه عددی مدیر بررسی فیش را ارسال کنید.')}}}
async function getSoroushFile(env,fileId,maxBytes=Number(env.MAX_UPLOAD_MB||40)*1024*1024){
  const meta=await api(env,'getFile',{file_id:fileId});
  if(!meta?.ok)throw Error(meta?.description||'دریافت مشخصات فایل از سروش ناموفق بود');
  const fileSize=Number(meta.result?.file_size||meta.result?.fileSize||0);
  if(fileSize>maxBytes)throw Error('حجم فایل از سقف مجاز بیشتر است.');
  const path=meta.result?.file_path||meta.result?.filePath||meta.result?.path;
  if(!path)throw Error('API سروش مسیر دانلود فایل را برنگرداند؛ قالب پاسخ getFile باید بررسی شود.');
  const url=path.startsWith('http')?path:`https://api.splus.ir/file/bot${env.BOT_TOKEN}/${String(path).replace(/^\//,'')}`;
  const r=await fetch(url,{signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw Error(`دانلود فایل از سروش ناموفق بود (${r.status})`);
  const declared=Number(r.headers.get('content-length')||0);
  if(declared>maxBytes)throw Error('حجم فایل از سقف مجاز بیشتر است.');
  const bytes=new Uint8Array(await r.arrayBuffer());
  if(bytes.byteLength>maxBytes)throw Error('حجم فایل از سقف مجاز بیشتر است.');
  return bytes;
}
async function sendBinaryDocument(env,cid,bytes,filename,caption='فایل آماده شد.'){
  const form=new FormData();form.set('chat_id',String(cid));form.set('caption',caption);
  form.set('document',new Blob([bytes],{type:'application/octet-stream'}),filename);
  const r=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/sendDocument`,{method:'POST',body:form,signal:AbortSignal.timeout(30000)});
  const j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر هنگام ارسال فایل'}));
  if(!r.ok||!j.ok)throw Error(j.description||`ارسال فایل ناموفق بود (${r.status})`);
  return j;
}
async function sendBinaryPhoto(env,cid,bytes,filename,caption='فیش واریزی تسویه همیار',mime='image/jpeg'){const form=new FormData();form.set('chat_id',String(cid));form.set('caption',caption);form.set('photo',new Blob([bytes],{type:mime}),filename);const r=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/sendPhoto`,{method:'POST',body:form,signal:AbortSignal.timeout(30000)});const j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر هنگام ارسال عکس'}));if(!r.ok||!j.ok)throw Error(j.description||`ارسال عکس ناموفق بود (${r.status})`);return j}

async function translateAndSend(env,cid,text){
  if(text.length>4500)return send(env,cid,'متن بیش از ۴۵۰۰ نویسه است. لطفاً آن را کوتاه‌تر کنید.');
  const chunks=[];let rest=String(text).trim();
  while(rest.length>0){
    if(rest.length<=1200){chunks.push(rest);break;}
    let cut=rest.lastIndexOf('\n',1200);if(cut<500)cut=rest.lastIndexOf(' ',1200);if(cut<300)cut=1200;
    chunks.push(rest.slice(0,cut));rest=rest.slice(cut).trim();
  }
  const requestJson=async(url,body,headers={})=>{
    const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(18000)});
    const j=await r.json().catch(()=>null);if(!r.ok||!j)throw Error(j?.error||j?.message||`HTTP ${r.status}`);return j;
  };
  const translateChunk=async(q)=>{
    const errors=[];
    if(env.TRANSLATE_URL){try{const j=await requestJson(env.TRANSLATE_URL,{q,source:'auto',target:'fa',format:'text'});const v=j.translatedText||j.translation||j.translated_text;if(v)return String(v);throw Error('پاسخ سرویس اصلی فاقد متن ترجمه بود');}catch(e){errors.push('custom:'+String(e).slice(0,100));}}
    if(env.LIBRETRANSLATE_URL){try{const j=await requestJson(env.LIBRETRANSLATE_URL.replace(/\/$/,'')+'/translate',{q,source:'auto',target:'fa',format:'text'},env.LIBRETRANSLATE_API_KEY?{'x-api-key':env.LIBRETRANSLATE_API_KEY}:{});if(j.translatedText)return String(j.translatedText);throw Error('پاسخ LibreTranslate خالی بود');}catch(e){errors.push('libre:'+String(e).slice(0,100));}}
    try{
      const url='https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=fa&dt=t&q='+encodeURIComponent(q);
      const r=await fetch(url,{signal:AbortSignal.timeout(18000),headers:{'accept':'application/json'}});if(!r.ok)throw Error('Google HTTP '+r.status);const j=await r.json();const v=Array.isArray(j?.[0])?j[0].map(x=>x?.[0]||'').join(''):'';if(v.trim())return v;throw Error('Google پاسخ ترجمه خالی داد');
    }catch(e){errors.push('google:'+String(e).slice(0,100));}
    try{
      const url='https://api.mymemory.translated.net/get?q='+encodeURIComponent(q)+'&langpair=autodetect%7Cfa';
      const r=await fetch(url,{signal:AbortSignal.timeout(18000)});const j=await r.json().catch(()=>null);if(r.ok&&j?.responseStatus===200&&j.responseData?.translatedText)return String(j.responseData.translatedText);throw Error(j?.responseDetails||'MyMemory پاسخ معتبر نداد');
    }catch(e){errors.push('mymemory:'+String(e).slice(0,100));}
    throw Error(errors.join(' | ')||'همه سرویس‌های ترجمه ناموفق بودند');
  };
  try{
    const out=[];for(const chunk of chunks)out.push(await translateChunk(chunk));
    const result=out.join('\n');await log(env,cid,'translation_completed',`${text.length} chars; chunks=${chunks.length}`);
    return send(env,cid,'🌐 ترجمه فارسی:\n\n'+result);
  }catch(e){await log(env,cid,'translation_error',String(e),'error');return send(env,cid,'⚠️ ترجمه انجام نشد. خطا در سرویس‌های ترجمه ثبت شد؛ لطفاً کمی بعد دوباره تلاش کنید.');}
}
async function runProcessor(env,cid,action,payload){
  if(!(await active(env,cid)))return requireSub(env,cid);
  try{
    const max=Number(env.MAX_UPLOAD_MB||40)*1024*1024;
    const load=async f=>{
      const b=await getSoroushFile(env,f.file_id,max);
      if(b.byteLength>max)throw Error('حجم یکی از فایل‌ها از سقف مجاز بیشتر است.');
      if(!b.byteLength)throw Error('فایل خالی است.');
      return b;
    };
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
      const r=await fetch('https://v2.convertapi.com/convert/pdf/to/jpg?Secret='+encodeURIComponent(env.CONVERTAPI_SECRET),{method:'POST',body:form,signal:AbortSignal.timeout(60000)});const j=await r.json();if(!r.ok||!j.Files?.length)throw Error(j.Message||'تبدیل PDF به تصویر ناموفق بود');
      const zip=new JSZip();for(let i=0;i<j.Files.length;i++){const fr=await fetch(j.Files[i].Url,{signal:AbortSignal.timeout(30000)});if(!fr.ok)throw Error('دریافت تصویر تبدیل‌شده ناموفق بود');zip.file(j.Files[i].FileName||`page-${i+1}.jpg`,await fr.arrayBuffer())}
      output=await zip.generateAsync({type:'uint8array',compression:'DEFLATE'});filename='hamyar-pdf-images.zip';caption='🖼 تصاویر صفحات PDF در فایل ZIP';
    }else throw Error('عملیات ناشناخته است.');
    await sendBinaryDocument(env,cid,output,filename,caption);await log(env,cid,'file_processed',action);await clearState(env,cid);
  }catch(e){await log(env,cid,'processor_error',String(e),'error');await send(env,cid,'⚠️ پردازش فایل انجام نشد: '+String(e).slice(0,250));await clearState(env,cid)}
}
async function handleMessage(env,m){let cid=m.chat?.id;if(!cid)return;let txt=(m.text||'').trim();log(env,cid,'message',txt.slice(0,300));let stP=getState(env,cid);let u=await user(env,cid);if(!u){await env.DB.prepare('INSERT INTO users(chat_id,first_name,username,created_at,last_seen) VALUES(?,?,?,?,?)').bind(String(cid),m.from?.first_name||'',m.from?.username||'',now(),now()).run();u=await user(env,cid)}else bg(env,env.DB.prepare('UPDATE users SET first_name=?,username=?,last_seen=? WHERE chat_id=?').bind(m.from?.first_name||u.first_name,m.from?.username||u.username,now(),String(cid)).run());if(u?.is_blocked)return send(env,cid,'⛔ دسترسی حساب شما محدود شده است.');if(txt.startsWith('/start')){let ref=txt.split('ref_')[1]?.trim();if(ref){let inviter=await env.DB.prepare('SELECT chat_id FROM users WHERE referral_code=? OR chat_id=? LIMIT 1').bind(ref,ref).first();const inviterId=String(inviter?.chat_id||'');if(inviterId&&inviterId!==String(cid)){await env.DB.prepare('INSERT OR IGNORE INTO referrals(inviter_id,invitee_id,created_at) VALUES(?,?,?)').bind(inviterId,String(cid),now()).run();await env.DB.prepare('UPDATE users SET referrer_id=? WHERE chat_id=? AND referrer_id IS NULL').bind(inviterId,String(cid)).run()}}return u?.role_selected&&authenticated(u)?menu(env,cid):start(env,cid)}if(txt==='/admin'&&await isAdmin(env,cid))return adminMenu(env,cid);if(txt==='🏠 منوی اصلی'||txt==='/menu'){await clearState(env,cid);return menu(env,cid);}let st=await stP,p=st.payload;if(!authenticated(u)&&!st.action)return start(env,cid);
if(st.action==='withdraw_holder'&&txt){const holder=txt.trim().replace(/\s+/g,' ');if(holder.length<4||holder.length>100)return send(env,cid,'نام دارنده کارت باید بین ۴ تا ۱۰۰ نویسه باشد. دوباره ارسال کنید:');await state(env,cid,'withdraw_card',{...p,cardholder_name:holder});return send(env,cid,'حالا شماره کارت ۱۶ رقمی را ارسال کنید:')}
if(st.action==='withdraw_card'&&txt){
  const card=txt.replace(/[\s-]/g,'');
  if(!/^\d{16}$/.test(card))return send(env,cid,'شماره کارت باید ۱۶ رقم باشد. دوباره ارسال کنید:');
  const amount=Number(p.amount||0),min=Number(env.MIN_WITHDRAW||100000);
  if(amount<min)return send(env,cid,'مبلغ اعتبار به حداقل تسویه نمی‌رسد.');
  const current=await env.DB.prepare('SELECT referral_credit FROM users WHERE chat_id=?').bind(String(cid)).first();
  if(Number(current?.referral_credit||0)<amount)return send(env,cid,'اعتبار شما تغییر کرده است؛ دوباره بخش درآمدزایی را بررسی کنید.');
  const requestRef=crypto.randomUUID();
  const results=await env.DB.batch([
    env.DB.prepare("INSERT INTO withdrawals(chat_id,amount,card_number,full_card_number,cardholder_name,status,created_at,request_ref) SELECT ?,?,?,?,?, 'pending',?,? WHERE (SELECT referral_credit FROM users WHERE chat_id=?)>=?").bind(String(cid),amount,card.slice(-4),card,String(p.cardholder_name||''),now(),requestRef,String(cid),amount),
    env.DB.prepare("UPDATE users SET referral_credit=referral_credit-? WHERE chat_id=? AND referral_credit>=? AND EXISTS(SELECT 1 FROM withdrawals WHERE request_ref=? AND status='pending')").bind(amount,String(cid),amount,requestRef)
  ]);
  if(!(results?.[0]?.meta?.changes>0&&results?.[1]?.meta?.changes>0))return send(env,cid,'ثبت درخواست تسویه انجام نشد؛ دوباره تلاش کنید.');
  const withdrawal=await env.DB.prepare('SELECT id FROM withdrawals WHERE request_ref=?').bind(requestRef).first();
  const adminId=env.ADMIN_ID;if(adminId)await send(env,adminId,`درخواست تسویه جدید #${withdrawal.id}\nکاربر: ${cid}\nمبلغ: ${amount.toLocaleString('fa-IR')} تومان\nنام دارنده کارت: ${p.cardholder_name||'—'}\nشماره کارت: ${card}\nبرای مدیریت و ارسال فیش، از داشبورد سایت وارد بخش «تسویه حساب‌ها» شوید.`);
  await clearState(env,cid);return send(env,cid,'درخواست تسویه شما برای بررسی مدیر ارسال شد.');
}
if(st.action==='receipt_wait'&&(m.photo?.length||m.document)){if(m.document&&!/^(application\/pdf|image\/(jpeg|png))$/i.test(m.document.mime_type||''))return send(env,cid,'لطفاً تصویر فیش یا PDF ارسال کنید.');let file=m.photo?.at(-1)?.file_id||m.document?.file_id,type=m.document?'document':'photo';let purchase=st.payload||{};let receiptAmount=Number(purchase.amount|| (u.user_type==='teacher'?369000:99000));let ins=await env.DB.prepare("INSERT INTO payments(chat_id,amount,receipt_file_id,status,created_at,receipt_type,gateway,purchase_type,purchase_grade) VALUES(?,?,?, 'pending',?,?, 'manual',?,?)").bind(String(cid),receiptAmount,file,now(),type,purchase.purchase_type||null,purchase.purchase_grade||null).run();let payAdmin=await paymentReviewerId(env);if(payAdmin){let q={id:ins.meta.last_row_id};await inline(env,payAdmin,`فیش جدید از ${u.first_name||cid} | ${Number(env.SUBSCRIPTION_PRICE||99000).toLocaleString('en-US')} تومان`,[[btn('تأیید','a:payok:'+q.id),btn('رد','a:payno:'+q.id)],[btn('📥 فیش‌های در انتظار','a:payments')]]);await api(env,type==='document'?'sendDocument':'sendPhoto',{chat_id:payAdmin,[type]:file})}await clearState(env,cid);return send(env,cid,'✅ فیش شما ثبت شد و پس از بررسی نتیجه اعلام می‌شود.')}
if(st.action==='admin_subject'&&await isAdmin(env,cid)&&txt){const subject=txt.trim();if(subject.length>100)return send(env,cid,'نام دسته حداکثر ۱۰۰ نویسه باشد.');const duplicate=await env.DB.prepare('SELECT subject FROM notes WHERE kind=? AND grade=? AND field=? AND lower(trim(subject))=lower(?) LIMIT 1').bind(p.kind,p.grade,p.field||'',subject).first();if(duplicate){p.subject=duplicate.subject;return adminChapterChoices(env,cid,null,p)}p.subject=subject;await state(env,cid,'admin_chapter',p);return send(env,cid,'نام فصل یا بخش را ارسال کنید:')}
if(st.action==='admin_chapter'&&await isAdmin(env,cid)&&txt){const chapter=txt.trim();if(chapter.length>120)return send(env,cid,'نام فصل حداکثر ۱۲۰ نویسه باشد.');const duplicate=await env.DB.prepare('SELECT chapter FROM notes WHERE kind=? AND grade=? AND field=? AND subject=? AND lower(trim(chapter))=lower(?) LIMIT 1').bind(p.kind,p.grade,p.field||'',p.subject,chapter).first();if(duplicate){p.chapter=duplicate.chapter;return beginAdminFiles(env,cid,p)}p.chapter=chapter;return beginAdminFiles(env,cid,p)}if(st.action==='admin_file'&&await isAdmin(env,cid)&&m.document){if((m.document.mime_type||'').toLowerCase()!=='application/pdf'&&!/\.pdf$/i.test(m.document.file_name||''))return send(env,cid,'فقط فایل PDF ارسال کنید.');if(Number(m.document.file_size||0)>Number(env.MAX_UPLOAD_MB||40)*1024*1024)return send(env,cid,'حجم فایل از سقف مجاز بیشتر است.');p.file_id=m.document.file_id;p.suggested_title=(m.document.file_name||'فایل جدید').replace(/\.pdf$/i,'');await state(env,cid,'admin_title',p);return send(env,cid,'عنوان فایل را ارسال کنید: '+p.suggested_title)}if(st.action==='admin_title'&&await isAdmin(env,cid)&&txt){if(txt.length>180)return send(env,cid,'عنوان فایل حداکثر ۱۸۰ نویسه باشد.');await env.DB.prepare('INSERT INTO notes(title,kind,grade,field,file_id,file_type,uploaded_by,created_at,subject,chapter) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(txt,p.kind,p.grade,p.field||'',p.file_id,'document',String(cid),now(),p.subject||'',p.chapter||'').run();await state(env,cid,'admin_file',p);return inline(env,cid,'✅ فایل ثبت شد. PDF بعدی را ارسال کنید یا افزودن را تمام کنید.',[[btn('✅ پایان افزودن فایل‌ها','a:adddone')],[btn('↩️ افزودن به دسته دیگر','a:add:'+p.kind)]])}
if(st.action==='admin_pay_id_wait'&&await isAdmin(env,cid)&&/^\d{1,20}$/.test(txt)){await env.DB.prepare('INSERT INTO bot_settings(key,value) VALUES(\'admin_pay_id\',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(txt).run();await clearState(env,cid);return send(env,cid,'مدیر بررسی فیش ذخیره شد.')}
if(['merge','img2pdf'].includes(st.action)&&(m.photo?.length||m.document)){
  if(!(await active(env,cid)))return requireSub(env,cid);
  const isPhoto=!!m.photo?.length;
  if(st.action==='merge'&&(isPhoto||((m.document?.mime_type||'').toLowerCase()!=='application/pdf'&&!/\.pdf$/i.test(m.document?.file_name||''))))return send(env,cid,'برای ادغام، فقط فایل PDF ارسال کنید.');
  if(st.action==='img2pdf'&&(!isPhoto&&!/^image\/(jpeg|png)$/i.test(m.document?.mime_type||'')))return send(env,cid,'برای تبدیل عکس به PDF، فقط تصویر JPG یا PNG ارسال کنید.');
  const file=isPhoto?m.photo.at(-1).file_id:m.document.file_id;
  const fileSize=isPhoto?Number(m.photo.at(-1).file_size||0):Number(m.document.file_size||0);
  if(fileSize>Number(env.MAX_UPLOAD_MB||40)*1024*1024)return send(env,cid,'حجم فایل از سقف مجاز بیشتر است.');
  p.files=p.files||[];p.files.push({file_id:file,type:isPhoto?'photo':'document'});await state(env,cid,st.action,p);
  return send(env,cid,`📥 فایل ${p.files.length} دریافت شد. پس از پایان، دکمه اتمام و پردازش را بزنید.`);
}
if(st.action==='split_wait'&&m.document){
  if((m.document.mime_type||'').toLowerCase()!=='application/pdf'&&!/\.pdf$/i.test(m.document.file_name||''))return send(env,cid,'برای تقطیع، فقط فایل PDF ارسال کنید.');
  if(Number(m.document.file_size||0)>Number(env.MAX_UPLOAD_MB||40)*1024*1024)return send(env,cid,'حجم فایل از سقف مجاز بیشتر است.');
  await state(env,cid,'split_range',{file_id:m.document.file_id});return send(env,cid,'بازه صفحات را به شکل «از-تا» ارسال کنید؛ مثال: 2-5')
}if(st.action==='split_range'&&/^\s*\d+\s*[-–]\s*\d+\s*$/.test(txt)){let [a,b]=txt.split(/[-–]/).map(Number);return runProcessor(env,cid,'split',{file_id:p.file_id,start_page:a,end_page:b})}if(st.action==='pdf2img_wait'&&m.document){
  if((m.document.mime_type||'').toLowerCase()!=='application/pdf'&&!/\.pdf$/i.test(m.document.file_name||''))return send(env,cid,'برای تبدیل PDF به تصویر، فقط فایل PDF ارسال کنید.');
  if(Number(m.document.file_size||0)>Number(env.MAX_UPLOAD_MB||40)*1024*1024)return send(env,cid,'حجم فایل از سقف مجاز بیشتر است.');
  return runProcessor(env,cid,'pdf2img',{file_id:m.document.file_id});
}if(st.action==='translate_wait'&&txt){if(!(await active(env,cid)))return requireSub(env,cid);await clearState(env,cid);return translateAndSend(env,cid,txt)}if(txt)return send(env,cid,'برای استفاده از همیار، از دکمه‌های منو استفاده کنید.');if(m.document||m.photo)return send(env,cid,'ابتدا ابزار مربوط را از منو انتخاب کنید.')}
async function stats(env){let q=async sql=>(await env.DB.prepare(sql).first())?.n||0;return {users:await q('SELECT COUNT(*) n FROM users'),new_today:await env.DB.prepare("SELECT COUNT(*) n FROM users WHERE date(created_at,'+3 hours','+30 minutes')=?").bind(faDate(new Date())).first().then(x=>x?.n||0),active_subscriptions:await q("SELECT COUNT(*) n FROM subscriptions WHERE is_active=1 AND julianday(expires_at)>julianday('now')"),inactive_subscriptions:await q("SELECT COUNT(*) n FROM users u LEFT JOIN subscriptions s USING(chat_id) WHERE s.chat_id IS NULL OR s.is_active=0 OR julianday(s.expires_at)<=julianday('now')"),pending_payments:await q("SELECT COUNT(*) n FROM payments WHERE status='pending'"),notes:await q('SELECT COUNT(*) n FROM notes'),activities:await q('SELECT COUNT(*) n FROM activity_log')}}

function normalizeQuestionHeader(value){
  return String(value??'').trim().toLowerCase().replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[\s‌_\-]+/g,'').replace(/[()（）]/g,'');
}
const QUESTION_HEADERS={
  grade:['پایه','پايه','grade'],subject:['درس','موضوع','subject'],chapter:['فصل','chapter'],section:['بخش','مبحث','section'],
  difficulty:['سطحدشواری','دشواری','difficulty'],question:['سؤال','سوال','متن سؤال','متن سوال','question'],
  option1:['گزینه۱','گزینه1','گزينه۱','گزينه1','option1'],option2:['گزینه۲','گزینه2','گزينه۲','گزينه2','option2'],
  option3:['گزینه۳','گزینه3','گزينه۳','گزينه3','option3'],option4:['گزینه۴','گزینه4','گزينه۴','گزينه4','option4'],
  correct_option:['گزینهصحیح','گزینهدرست','پاسخصحیح','گزینهصحیح(شماره)','correctoption','answer'],
  explanation:['توضیحصاسخ','توضیحپاسخ','پاسختشریحی','explanation']
};
function questionColumnMap(headers){
  const normalized=headers.map(normalizeQuestionHeader),map={};
  for(const [key,aliases] of Object.entries(QUESTION_HEADERS)){
    const choices=aliases.map(normalizeQuestionHeader);map[key]=normalized.findIndex(x=>choices.includes(x));
  }
  return map;
}
function cleanQuestionCell(v){return String(v??'').replace(/\u00a0/g,' ').trim();}
async function importQuestionFile(req,env){
  let form;try{form=await req.formData()}catch{return json({error:'فرم بارگذاری فایل قابل خواندن نیست.'},400)}
  const file=form.get('file');if(!file||typeof file.arrayBuffer!=='function')return json({error:'فایل Excel یا CSV انتخاب نشده است.'},400);
  const name=String(file.name||'').toLowerCase();if(!/\.(xlsx|xls|csv)$/.test(name))return json({error:'فقط فایل‌های XLSX، XLS یا CSV پذیرفته می‌شوند.'},400);
  if(file.size>5*1024*1024)return json({error:'حجم فایل نباید بیشتر از ۵ مگابایت باشد.'},413);
  let workbook;try{workbook=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:false});}catch(e){return json({error:'ساختار فایل قابل خواندن نیست: '+String(e.message||e).slice(0,160)},400)}
  const first=workbook.SheetNames?.[0],sheet=first&&workbook.Sheets[first];if(!sheet)return json({error:'برگه‌ای در فایل پیدا نشد.'},400);
  const rows=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:false,blankrows:false});if(rows.length<2)return json({error:'فایل فقط سرستون دارد و هیچ سؤالی در آن نیست.'},400);
  const map=questionColumnMap(rows[0]);const required=['grade','subject','chapter','section','difficulty','question','option1','option2','option3','option4','correct_option'];
  const missing=required.filter(k=>map[k]<0);if(missing.length)return json({error:'ستون‌های الزامی پیدا نشد: '+missing.map(k=>({grade:'پایه',subject:'درس',chapter:'فصل',section:'بخش',difficulty:'سطح دشواری',question:'سؤال',option1:'گزینه ۱',option2:'گزینه ۲',option3:'گزینه ۳',option4:'گزینه ۴',correct_option:'گزینه صحیح'}[k])).join('، ')},400);
  const out=[],errors=[];const difficultyMap={'آسان':'آسان','ساده':'آسان','easy':'آسان','متوسط':'متوسط','medium':'متوسط','معمولی':'متوسط','سخت':'سخت','دشوار':'سخت','hard':'سخت'};
  const digitMap={'۰':'0','۱':'1','۲':'2','۳':'3','۴':'4','۵':'5','۶':'6','۷':'7','۸':'8','۹':'9','٠':'0','١':'1','٢':'2','٣':'3','٤':'4','٥':'5','٦':'6','٧':'7','٨':'8','٩':'9'};
  for(let i=1;i<rows.length;i++){
    const row=rows[i]||[];if(!row.some(v=>cleanQuestionCell(v)))continue;
    const get=k=>map[k]>=0?cleanQuestionCell(row[map[k]]):'';
    const d=difficultyMap[get('difficulty').toLowerCase()];const correct=Number(get('correct_option').replace(/[۰-۹٠-٩]/g,x=>digitMap[x]));
    const item={grade:get('grade'),subject:get('subject'),chapter:get('chapter'),section:get('section'),difficulty:d,question:get('question'),option1:get('option1'),option2:get('option2'),option3:get('option3'),option4:get('option4'),correct_option:correct,explanation:get('explanation')};
    const bad=[];for(const k of required){if(!String(item[k]??'').trim())bad.push(({grade:'پایه',subject:'درس',chapter:'فصل',section:'بخش',difficulty:'سطح دشواری',question:'سؤال',option1:'گزینه ۱',option2:'گزینه ۲',option3:'گزینه ۳',option4:'گزینه ۴',correct_option:'گزینه صحیح'})[k]);}
    if(!d)bad.push('سطح دشواری (آسان/متوسط/سخت)');if(!Number.isInteger(correct)||correct<1||correct>4)bad.push('گزینه صحیح باید عدد ۱ تا ۴ باشد');
    if(item.grade.length>30||item.subject.length>100||item.chapter.length>120||item.section.length>120||item.question.length>10000||item.explanation.length>10000||[item.option1,item.option2,item.option3,item.option4].some(x=>x.length>3000))bad.push('طول یکی از فیلدها بیش از حد مجاز است');
    if(bad.length){errors.push({row:i+1,errors:[...new Set(bad)]});continue;}out.push(item);
    if(out.length>5000)return json({error:'حداکثر ۵۰۰۰ سؤال در هر بار بارگذاری مجاز است.'},413);
  }
  if(errors.length)return json({error:`فایل ${errors.length} ردیف نامعتبر دارد؛ هیچ سؤالی ثبت نشد.`,invalid_rows:errors.slice(0,40),invalid_count:errors.length},422);
  if(!out.length)return json({error:'هیچ ردیف سؤال معتبری در فایل پیدا نشد.'},400);
  const created=now();
  try{for(let i=0;i<out.length;i+=50){const batch=out.slice(i,i+50).map(x=>env.DB.prepare('INSERT INTO quiz_questions(grade,subject,chapter,section,difficulty,question,option1,option2,option3,option4,correct_option,explanation,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(x.grade,x.subject,x.chapter,x.section,x.difficulty,x.question,x.option1,x.option2,x.option3,x.option4,x.correct_option,x.explanation,created));await env.DB.batch(batch);}}
  catch(e){return json({error:'ذخیره سؤال‌ها در دیتابیس ناموفق بود: '+String(e.message||e).slice(0,180)},500)}
  await log(env,null,'question_bank_import',`file=${String(file.name||'')}; rows=${out.length}`);
  return json({ok:true,inserted:out.length});
}
// ===== ساخت فایل HTML آزمون (دانش‌آموز و چاپی معلم) =====
// موتور نمایش فرمول و منطق صفحه به‌صورت String.raw نگه‌داری می‌شود تا نیازی به دوبار escape کردن \ نباشد.
// هر دو خروجی (آفلاین دانش‌آموز و چاپی معلم) از همین موتور مشترک استفاده می‌کنند.
const SAHEL_FACE=`@font-face{font-family:SahelX;src:url(data:font/ttf;base64,${SAHEL_B64}) format('truetype');font-display:swap}`;
const MATHJAX_TAG=`<script>window.MathJax={svg:{fontCache:'local'},startup:{typeset:false,ready:function(){MathJax.startup.defaultReady();if(window.upgradeMath)upgradeMath(document)}}}</script><script async src="https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-svg.js"></script>`;
const EXAM_MATH_CSS=`.math{direction:ltr;unicode-bidi:isolate;display:inline-block;vertical-align:-.18em;max-width:100%;overflow-x:auto;white-space:normal;font-family:'Cambria Math','STIX Two Math',Cambria,serif;font-size:1.16em;line-height:1.65;padding:0 .12em;margin:0 .08em;color:#172554}.frac{display:inline-flex;flex-direction:column;justify-content:center;vertical-align:middle;text-align:center;line-height:1.05;margin:0 3px;min-width:1.05em}.frac>span:first-child{border-bottom:1.4px solid currentColor;padding:0 4px 3px}.frac>span:last-child{padding:3px 4px 0}.radical{display:inline-flex;align-items:center;vertical-align:middle}.radical>span{border-top:1.4px solid currentColor;padding:2px 4px 0}.ovl{border-top:1.4px solid currentColor}.textext{font-family:Tahoma,Arial,sans-serif;font-size:.9em}.math sup,.math sub{font-size:.72em;line-height:0;position:relative;vertical-align:baseline}.math sup{top:-.58em}.math sub{bottom:-.22em}.question .math,.qtext .math,.otext .math{white-space:normal}`;
const EXAM_MATH_JS=String.raw`
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
var TEX_SYMBOLS={hbar:'ℏ',aleph:'ℵ',wp:'℘',oplus:'⊕',otimes:'⊗',ominus:'⊖',odot:'⊙',land:'∧',lor:'∨',neg:'¬',simeq:'≃',sim:'∼',subseteq:'⊆',supseteq:'⊇',nsubseteq:'⊈',gets:'←',mapsto:'↦',uparrow:'↑',downarrow:'↓',Uparrow:'⇑',Downarrow:'⇓',implies:'⇒',Longrightarrow:'⟹',Longleftrightarrow:'⟺',times:'×',cdot:'·',div:'÷',pm:'±',mp:'∓',leq:'≤',le:'≤',geq:'≥',ge:'≥',neq:'≠',ne:'≠',approx:'≈',pi:'π',theta:'θ',alpha:'α',beta:'β',gamma:'γ',Delta:'Δ',delta:'δ',lambda:'λ',mu:'μ',sigma:'σ',omega:'ω',phi:'φ',infty:'∞',sum:'∑',prod:'∏',int:'∫',rightarrow:'→',to:'→',leftarrow:'←',leftrightarrow:'↔',Rightarrow:'⇒',in:'∈',notin:'∉',subset:'⊂',cup:'∪',cap:'∩',emptyset:'∅',degree:'°',circ:'°',angle:'∠',triangle:'△',perp:'⊥',parallel:'∥',ldots:'…',cdots:'⋯',therefore:'∴',ell:'ℓ',varepsilon:'ε',not:'¬',nmid:'∤',mid:'∣',because:'∵',iff:'⇔',equiv:'≡',cong:'≅',propto:'∝',forall:'∀',exists:'∃',partial:'∂',nabla:'∇',Re:'ℜ',Im:'ℑ'};
var TEX_FUNCS={log:1,ln:1,sin:1,cos:1,tan:1,cot:1,lim:1,max:1,min:1};
function texMath(src){
 var input=String(src==null?'':src).trim(),pos=0;
 function peek(){return input.charAt(pos)}
 function skipSpaces(){while(pos<input.length&&/\s/.test(peek()))pos++}
 function until(end){var out='';while(pos<input.length&&peek()!==end)out+=atom();return out}
 function group(){skipSpaces();if(peek()==='{'){pos++;var v=until('}');if(peek()==='}')pos++;return v}return atom()}
 function atom(){
  var c=input.charAt(pos++);
  if(!c)return '';
  if(c==='{'){var v=until('}');if(peek()==='}')pos++;return v}
  if(c==='}')return '';
  if(c==='^'||c==='_'){
   var nx=peek();
   if(!nx||nx==='_'||/\s/.test(nx))return esc(c);
   var g=group();
   if(c==='^'&&g==='°')return g;
   return c==='^'?'<sup>'+g+'</sup>':'<sub>'+g+'</sub>';
  }
  if(c==='\n')return '<br>';
  var supMap={'⁰':'0','¹':'1','²':'2','³':'3','⁴':'4','⁵':'5','⁶':'6','⁷':'7','⁸':'8','⁹':'9','⁺':'+','⁻':'-','⁼':'=','⁽':'(','⁾':')'};
  var subMap={'₀':'0','₁':'1','₂':'2','₃':'3','₄':'4','₅':'5','₆':'6','₇':'7','₈':'8','₉':'9','₊':'+','₋':'-','₌':'=','₍':'(','₎':')'};
  if(supMap[c]){var sup=supMap[c];while(pos<input.length&&supMap[peek()])sup+=supMap[input.charAt(pos++)];return '<sup>'+sup+'</sup>'}
  if(subMap[c]){var sub=subMap[c];while(pos<input.length&&subMap[peek()])sub+=subMap[input.charAt(pos++)];return '<sub>'+sub+'</sub>'}
  if(c!=='\\')return esc(c);
  var d=peek();
  if(!d)return '';
  if(d==='\\'){pos++;return '<br>'}
  if('{}%$&#_'.indexOf(d)>=0){pos++;return esc(d)}
  if(d===','||d===';'||d===':'||d===' '){pos++;return '&nbsp;'}
  if(d==='!'){pos++;return ''}
  var m=input.slice(pos).match(/^[A-Za-z]+/);
  if(!m){pos++;return esc(d)}
  pos+=m[0].length;
  var cmd=m[0];
  if(cmd==='frac'||cmd==='dfrac'||cmd==='tfrac'){var n=group(),dn=group();return '<span class="frac"><span>'+n+'</span><span>'+dn+'</span></span>'}
  if(cmd==='sqrt'){var deg='';if(peek()==='['){pos++;deg=until(']');if(peek()===']')pos++}var r=group();return '<span class="radical">'+(deg?'<sup>'+deg+'</sup>':'')+'√<span>'+r+'</span></span>'}
  if(cmd==='overline'||cmd==='bar'||cmd==='overrightarrow'||cmd==='vec')return '<span class="ovl">'+group()+'</span>';
  if(cmd==='text'||cmd==='mathrm'||cmd==='mathbf'||cmd==='mathit'||cmd==='operatorname')return '<span class="textext">'+group()+'</span>';
  if(cmd==='left'||cmd==='right'){if(peek()==='.')pos++;return ''}
  if(cmd==='quad')return '&nbsp;&nbsp;';
  if(cmd==='qquad')return '&nbsp;&nbsp;&nbsp;&nbsp;';
  if(TEX_FUNCS[cmd])return cmd;
  return TEX_SYMBOLS[cmd]||esc(cmd);
 }
 var out='';
 while(pos<input.length)out+=atom();
 return '<span class="math" dir="ltr" data-tex="'+esc(input)+'">'+out+'</span>';
}
function toTex(t){
 var sup='⁰¹²³⁴⁵⁶⁷⁸⁹',sub='₀₁₂₃₄₅₆₇₈₉';
 return t.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g,function(m){return '^{'+m.split('').map(function(c){return sup.indexOf(c)}).join('')+'}'})
  .replace(/[₀₁₂₃₄₅₆₇₈₉]+/g,function(m){return '_{'+m.split('').map(function(c){return sub.indexOf(c)}).join('')+'}'})
  .replace(/√\s*(\(([^()]*)\)|[0-9]+|[A-Za-z])/g,function(m,a,b){return '\\sqrt{'+(b===undefined?a:b)+'}'})
  .replace(/(^|[^\\])%/g,'$1\\%');
}
// اگر MathJax در دسترس باشد فرمول‌ها حرفه‌ای رسم می‌شوند؛ در حالت آفلاین همان موتور داخلی می‌ماند.
function upgradeMath(root){
 if(!window.MathJax||!MathJax.tex2svg)return;
 root.querySelectorAll('.math[data-tex]').forEach(function(el){
  try{var node=MathJax.tex2svg(toTex(el.getAttribute('data-tex')),{display:false});
   if(node.querySelector('[data-mml-node="merror"]'))return;
   el.innerHTML='';el.appendChild(node.querySelector('svg'));el.removeAttribute('data-tex');el.classList.add('mj');
  }catch(e){}
 });
}
function plainText(s){return esc(s).replace(/\n/g,'<br>')}
var MATH_RE=/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\d)/g;
var LOOKS_LIKE_TEX=/\\[A-Za-z]+|[A-Za-z0-9)\]]\^[A-Za-z0-9{(-]/;
function renderBareTexInText(value){
 // فرمول‌های بدون delimiter را هم به‌صورت یک واحد کامل پردازش می‌کنیم؛
 // به‌خصوص نباید پیشوندی مثل (5 از فرمول جدا و به متن عادی تبدیل شود.
 var known=/\\(?:frac|dfrac|tfrac|sqrt|times|cdot|div|pm|mp|leq|le|geq|ge|neq|ne|approx|pi|theta|alpha|beta|gamma|Delta|delta|lambda|mu|sigma|omega|phi|infty|sum|prod|int|rightarrow|to|leftarrow|leftrightarrow|Rightarrow|in|notin|subset|cup|cap|emptyset|degree|circ|angle|triangle|perp|parallel|ldots|cdots|therefore|overline|bar|vec|text|mathrm|mathbf|mathit|operatorname|ell|varepsilon|not|nmid|mid|because|iff|equiv|cong|propto|forall|exists|partial|nabla|Re|Im|hbar|aleph|wp|oplus|otimes|ominus|odot|land|lor|neg|gets|mapsto|uparrow|downarrow|Uparrow|Downarrow|implies|Longrightarrow|Longleftrightarrow|simeq|sim|subseteq|supseteq|nsubseteq|not\s*\\in)\b/;
 var supers=/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾]/, subs=/[₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎]/;
 function mathToken(part){
  var candidate=part.replace(/^[،؛:]+|[،؛:!?؟.,]+$/g,'');
  if(!candidate)return null;
  var hasTex=known.test(candidate);
  known.lastIndex=0;
  var hasMath=/[=+*/÷×^_≤≥≠±∓∝∈∉∪∩∑∏∫√∞]/.test(candidate)||supers.test(candidate)||subs.test(candidate)||/\d[A-Za-z]|[A-Za-z]\d/.test(candidate);
  var allowed=/^(?:[A-Za-z0-9{}^_+\-*/=().,\[\];:!<>≤≥≠±∓÷×·√∞πθΔαβγλμσωφ∑∏∫∂∇∈∉⊂⊆⊃⊇∪∩∅∀∃∧∨¬∝≈≡≅∼↔→←⇒⇔°′″⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎]|\\[A-Za-z]+)*$/.test(candidate);
  if((hasTex||hasMath)&&allowed){
   var at=part.indexOf(candidate);
   return plainText(part.slice(0,at))+texMath(candidate)+plainText(part.slice(at+candidate.length));
  }
  return null;
 }
 return String(value).split(/(\s+)/).map(function(part){
  if(!part||/^\s+$/.test(part))return part.replace(/\n/g,'<br>');
  return mathToken(part)||plainText(part);
 }).join('');
}
function rich(el,text){
 var raw=String(text==null?'':text).replace(/\*\*/g,'');
 // در سؤال‌هایی که صریحاً درباره نماد علمی هستند، برخی فایل‌های Word/Excel توان را تخت می‌کنند:
 // 4×103 در این بافت به‌صورت 4×10^3 بازیابی می‌شود. در متن‌های عادی هیچ حدسی زده نمی‌شود.
 if(/نماد\s+علمی/.test(raw))raw=raw.replace(/([×x*]\s*10)([+-]?\d{1,2})(?=[)\s؟?!،؛.]|$)/g,'$1^{$2}');
 var hasFa=/[\u0600-\u06FF]/.test(raw);
 el.setAttribute('dir',hasFa?'rtl':(/[A-Za-z]/.test(raw)?'ltr':'rtl'));
 var re=new RegExp(MATH_RE.source,'g'),last=0,out='',found=false,m;
 while((m=re.exec(raw))){
  found=true;
  out+=renderBareTexInText(raw.slice(last,m.index));
  out+=texMath(m[1]||m[2]||m[3]||m[4]);
  last=re.lastIndex;
 }
 out+=renderBareTexInText(raw.slice(last));
 if(!found&&!hasFa&&LOOKS_LIKE_TEX.test(raw))out=texMath(raw);
 el.innerHTML=out;
 upgradeMath(el);
}
`;
const EXAM_APP_JS=String.raw`
var index=0,answers={},finished=false,clock=null;
function $(id){return document.getElementById(id)}
function fa(n){return Number(n).toLocaleString('fa-IR')}
var levelText=[DATA.meta.grade,DATA.meta.subject,DATA.meta.chapter||'همه فصل‌ها',DATA.meta.section||'همه بخش‌ها',DATA.meta.difficulty||'همه سطح‌ها'].filter(Boolean).join(' | ');
$('meta').textContent=levelText+' — '+DATA.questions.length+' سؤال';
function render(){
 var q=DATA.questions[index];
 $('number').textContent='سؤال '+(index+1)+' از '+DATA.questions.length;
 rich($('question'),q.question);
 $('options').innerHTML='';
 for(var n=1;n<=4;n++){(function(n){
  var label=document.createElement('label');label.className='opt'+(answers[q.id]===n?' selected':'');
  var radio=document.createElement('input');radio.type='radio';radio.name='answer';radio.checked=answers[q.id]===n;radio.disabled=finished;
  radio.onchange=function(){answers[q.id]=n;render()};
  var span=document.createElement('span');span.className='otext';rich(span,q['option'+n]);
  label.appendChild(radio);label.appendChild(span);$('options').appendChild(label);
 })(n)}
 $('prev').disabled=index===0||finished;
 $('next').disabled=index===DATA.questions.length-1||finished;
 $('submit').classList.toggle('hidden',finished);
 $('bar').style.width=((index+1)/DATA.questions.length*100)+'%';
 $('answered').textContent='پاسخ‌داده‌شده: '+Object.keys(answers).length+' / '+DATA.questions.length;
 $('nav').innerHTML='';
 DATA.questions.forEach(function(x,i){
  var b=document.createElement('button');b.textContent=i+1;
  b.className=(answers[x.id]?'done ':'')+(i===index?'current':'');b.disabled=finished;
  b.onclick=function(){index=i;render()};$('nav').appendChild(b);
 });
}
$('prev').onclick=function(){if(index>0){index--;render()}};
$('next').onclick=function(){if(index<DATA.questions.length-1){index++;render()}};
function finish(){
 if(finished)return;
 finished=true;clearInterval(clock);
 var correct=0,wrong=0,unanswered=0,levels={'آسان':0,'متوسط':0,'سخت':0};
 DATA.questions.forEach(function(q){
  if(levels[q.difficulty]!==undefined)levels[q.difficulty]++;
  if(!answers[q.id])unanswered++;else if(answers[q.id]===Number(q.correct_option))correct++;else wrong++;
 });
 var total=DATA.questions.length,pct=Math.round(correct/total*100);
 ['exam','navCard','progressCard'].forEach(function(id){$(id).classList.add('hidden')});
 $('result').classList.remove('hidden');
 var color=pct>=70?'#0f9f6e':pct>=40?'#d98a04':'#d9364c';
 var msg=pct>=90?'درخشان بود!':pct>=70?'عالی پیش رفتی':pct>=40?'خوب است، جای رشد داری':'با مرور دوباره قوی‌تر می‌شوی';
 $('result').style.setProperty('--tone',color);
 $('msg').textContent=msg;
 $('stats').innerHTML=[['درست',correct,'ok'],['اشتباه',wrong,'no'],['بی‌پاسخ',unanswered,'na']].map(function(r,i){return '<div class="stat '+r[2]+'" style="animation-delay:'+(.5+i*.15)+'s"><b>'+fa(r[1])+'</b>'+r[0]+'</div>'}).join('');
 $('typeSummary').textContent='سطح سؤال‌ها: آسان '+fa(levels['آسان'])+'، متوسط '+fa(levels['متوسط'])+'، سخت '+fa(levels['سخت']);
 var groups={wrong:[],correct:[],unanswered:[]};
 DATA.questions.forEach(function(q,i){
  var mine=answers[q.id],right=Number(q.correct_option),status=!mine?'unanswered':mine===right?'correct':'wrong';
  var box=document.createElement('article');box.className='review-item '+status;
  var head=document.createElement('div');head.className='qtitle';
  head.innerHTML='<span class="qno">سؤال '+fa(i+1)+'</span><div class="qtext"></div>';
  rich(head.lastChild,q.question);box.appendChild(head);
  function line(cls,label,n){var p=document.createElement('div');p.className='ansline '+cls;p.innerHTML='<b>'+label+'</b><div class="otext"></div>';rich(p.lastChild,q['option'+n]);box.appendChild(p)}
  if(status==='wrong')line('no','✗ پاسخ تو',mine);
  line('ok',status==='correct'?'✓ پاسخ تو':'✓ پاسخ درست',right);
  if(q.explanation){var exp=document.createElement('div');exp.className='explain';rich(exp,q.explanation);box.appendChild(exp)}
  groups[status].push(box);
 });
 var tabs=[['wrong','پاسخ‌های اشتباه'],['correct','پاسخ‌های درست'],['unanswered','بی‌پاسخ']].filter(function(t){return t[0]!=='unanswered'||unanswered});
 $('review').innerHTML='';$('tabs').innerHTML='';
 function show(key){tabs.forEach(function(t){$('sec-'+t[0]).classList.toggle('off',t[0]!==key);$('tab-'+t[0]).setAttribute('aria-selected',t[0]===key)})}
 tabs.forEach(function(t){
  var btn=document.createElement('button');btn.id='tab-'+t[0];btn.className='tab';btn.setAttribute('role','tab');btn.textContent=t[1]+' ('+fa(groups[t[0]].length)+')';btn.onclick=function(){show(t[0])};$('tabs').appendChild(btn);
  var sec=document.createElement('section');sec.id='sec-'+t[0];sec.className='sec';sec.innerHTML='<h3>'+t[1]+'</h3>';
  if(!groups[t[0]].length)sec.insertAdjacentHTML('beforeend','<p class="muted">'+(t[0]==='wrong'?'هیچ پاسخ اشتباهی نداری.':'در این بخش سؤالی نیست.')+'</p>');
  groups[t[0]].forEach(function(x){sec.appendChild(x)});$('review').appendChild(sec);
 });
 show(wrong?'wrong':'correct');
 var still=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches,t0=null;
 function step(t){if(!t0)t0=t;var k=still?1:Math.min(1,(t-t0)/1600),v=pct*(1-Math.pow(1-k,3));$('pct').textContent=fa(Math.round(v))+'٪';$('arc').style.strokeDashoffset=100-v;if(k<1)requestAnimationFrame(step)}
 requestAnimationFrame(step);
 if(pct>=70&&!still)for(var i=0;i<70;i++){var c=document.createElement('i');c.className='confetti';c.style.left=Math.random()*100+'vw';c.style.background=['#2563eb','#0f9f6e','#f59e0b','#e11d74'][i%4];c.style.animationDelay=Math.random()*1.2+'s';document.body.appendChild(c);setTimeout(function(n){n.remove()},4800,c)}
 $('timer').textContent='پایان';window.scrollTo(0,0);
}
$('submit').onclick=function(){
 var left=DATA.questions.length-Object.keys(answers).length;
 $('confirmText').textContent=left>0?('هنوز '+left+' سؤال بدون پاسخ است. آزمون پایان یابد؟'):'آزمون پایان یابد و نتیجه نمایش داده شود؟';
 $('confirmBox').classList.remove('hidden');
};
$('confirmYes').onclick=finish;
$('confirmNo').onclick=function(){$('confirmBox').classList.add('hidden')};
var timerDeadline=Date.now()+DURATION_MIN*60*1000;
function tick(){
 if(finished)return;
 var seconds=Math.max(0,Math.ceil((timerDeadline-Date.now())/1000));
 $('timer').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
 if(seconds<=0)finish();
}
clock=setInterval(tick,250);tick();render();
`;

const FA_DIGITS=['','۱','۲','۳','۴'];
function examJson(questions,meta){
 const slim=questions.map(q=>({id:q.id,chapter:q.chapter||'',difficulty:q.difficulty||'',question:q.question||'',option1:q.option1||'',option2:q.option2||'',option3:q.option3||'',option4:q.option4||'',correct_option:Number(q.correct_option),explanation:q.explanation||''}));
 const safeMeta={grade:meta.grade||'',subject:meta.subject||'',chapter:meta.chapter||'',section:meta.section||'',difficulty:meta.difficulty||'',chapter_range:Array.isArray(meta.chapter_range)?meta.chapter_range:[],duration_minutes:Number(meta.duration_minutes)||30,chat_id:String(meta.chat_id||'')};
 return JSON.stringify({questions:slim,meta:safeMeta}).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
}
function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function buildOfflineExamHtml(questions,meta){
 const data=examJson(questions,meta),minutes=Number(meta.duration_minutes)||30;
 return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light"><title>آزمون همیار بات</title><style>
${EXAM_MATH_CSS}
${SAHEL_FACE}:root{font-family:SahelX,Tahoma,Arial,sans-serif;color:#172033;background:#f1f5f9}*{box-sizing:border-box}body{margin:0;padding:clamp(9px,2.2vw,22px);background:radial-gradient(ellipse at 12% 0%,#dbeafe 0,transparent 34%),linear-gradient(145deg,#f8fafc,#eef3f9)}.wrap{max-width:980px;margin:auto}.top,.card{background:rgba(255,255,255,.96);border:1px solid #e2e8f0;border-radius:18px;padding:clamp(14px,2.3vw,22px);margin-bottom:15px;box-shadow:0 8px 24px #0f172a0a}.top:first-of-type{border-top:4px solid #2563eb}.top{display:flex;justify-content:space-between;gap:14px;align-items:center;flex-wrap:wrap}.muted{color:#64748b;font-size:13px;line-height:1.9}.timer{font-weight:800;color:#b42318;font-size:clamp(19px,4vw,25px);direction:ltr;background:#fff1f2;border:1px solid #fecdd3;border-radius:12px;padding:7px 13px}.watermark{position:fixed;z-index:5;top:8px;left:8px;background:#fff;border:1px solid #cbd5e1;border-radius:9px;padding:6px 10px;font-size:10px;color:#334155;box-shadow:0 3px 12px #0f172a12;opacity:.96;pointer-events:none;direction:ltr}.brand{font-weight:800;color:#1d4ed8;letter-spacing:-.2px}.progress{height:9px;background:#e8eef5;border-radius:99px;overflow:hidden;margin-top:11px}.bar{height:100%;background:linear-gradient(90deg,#0f766e,#2563eb);width:0;border-radius:99px;transition:width .2s ease}.qtitle{font-weight:800;line-height:2.15;white-space:pre-wrap;color:#172554}.opts{display:grid;gap:10px;margin-top:17px}.opt{display:flex;gap:11px;align-items:flex-start;padding:13px 14px;border:1px solid #dbe3ed;border-radius:13px;cursor:pointer;line-height:2;min-width:0;background:#fff;transition:border-color .15s,background .15s,transform .15s}.opt:hover{border-color:#93c5fd;background:#f8fbff}.opt.selected{border-color:#2563eb;background:#eff6ff;box-shadow:0 0 0 2px #dbeafe inset}.opt input{margin-top:9px;flex:0 0 auto;accent-color:#2563eb}.actions,.nav{display:flex;gap:9px;flex-wrap:wrap;margin-top:17px}button{border:0;border-radius:11px;padding:11px 17px;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:white;cursor:pointer;font:inherit;font-weight:700;min-height:43px;box-shadow:0 3px 8px #1d4ed822;transition:filter .15s,transform .15s}button:hover:not(:disabled){filter:brightness(1.04);transform:translateY(-1px)}button.secondary{background:#e8eef7;color:#26364d;box-shadow:none}button:disabled{opacity:.45;cursor:not-allowed;transform:none}.nav button{min-width:41px;padding:8px 10px;box-shadow:none}.nav .done{background:#0f766e}.nav .current{outline:3px solid #bfdbfe}.result{font-size:clamp(17px,3vw,21px);font-weight:800;line-height:2;color:#14532d}.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin:15px 0}.stat{padding:12px;border-radius:13px;background:linear-gradient(180deg,#fff,#f8fafc);text-align:center;border:1px solid #e2e8f0}.stat b{display:block;font-size:21px;color:#1e3a8a}.review-item{border:1px solid #e2e8f0;border-right:6px solid #94a3b8;border-radius:14px;padding:14px;margin:11px 0;background:#fff;break-inside:avoid;box-shadow:0 3px 12px #0f172a08}.review-item.correct{border-right-color:#16a34a;background:#f0fdf4}.review-item.wrong{border-right-color:#dc2626;background:#fef2f2}.review-item.unanswered{border-right-color:#94a3b8;background:#f1f5f9}.level{display:inline-block;font-size:12px;padding:4px 9px;border-radius:20px;background:#e2e8f0;color:#334155;margin:0 4px}.explain{background:#f8fafc;border-right:3px solid #0f766e;padding:11px 13px;margin-top:10px;border-radius:9px;white-space:pre-wrap;line-height:2;overflow-wrap:anywhere}.hidden{display:none}.qtext{overflow-wrap:anywhere;white-space:pre-wrap;line-height:2.15}.footer{position:relative;text-align:center;padding:22px 8px 38px}.footer .chatid{position:absolute;left:8px;bottom:6px;font-size:10px;direction:ltr;color:#64748b}.summaryline{line-height:2}.print-only{display:none}
@media(max-width:600px){body{padding:7px}.top,.card{border-radius:11px;padding:12px}.stats{grid-template-columns:repeat(2,minmax(0,1fr))}.actions button{flex:1 1 42%;padding:10px 8px}.nav button{min-width:36px}.watermark{top:4px;left:4px;font-size:9px;padding:4px 6px}.muted{font-size:12px}}
@media print{@page{size:A4;margin:12mm}body{padding:0;background:#fff;color:#000}.wrap{max-width:none}.top,.card{box-shadow:none;border-color:#bbb;break-inside:avoid}.watermark{position:fixed;top:0;left:0;border:1px solid #777;opacity:1}.actions,.nav,#exam{display:none!important}#result{display:block!important}.review-item{break-inside:avoid}.footer{padding-bottom:20px}.print-only{display:block}button{display:none!important}}
.qno{font-weight:bold}.qtitle .qtext{display:block}.confirm{margin-top:12px;padding:12px;border:1px solid #fcd34d;background:#fffbeb;border-radius:10px;line-height:2}.confirm button{margin:4px 4px 0 0}.otext{min-width:0}
.result{text-align:center}.ring{position:relative;width:210px;margin:auto}.ring svg{width:100%;transform:rotate(-90deg)}.ring circle{fill:none;stroke-width:3}.ring .track{stroke:#e8eef5}#arc{stroke:var(--tone);stroke-linecap:round;stroke-dasharray:100;stroke-dashoffset:100}#pct{position:absolute;inset:0;display:grid;place-items:center;font-size:46px;font-weight:800;color:var(--tone)}#msg{font-size:23px;margin:10px 0}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.stat{padding:12px;border-radius:14px;animation:pop .5s both cubic-bezier(.2,1.6,.4,1)}.stat b{display:block;font-size:28px}.stat.ok,.ansline.ok{background:#e7f8f0;color:#05603a}.stat.no,.ansline.no{background:#fdecef;color:#97152a}.stat.na{background:#eef2f7;color:#475467}.tabs{display:flex;gap:8px;margin:20px 0 6px;flex-wrap:wrap}.tab{flex:1;background:#eef2f7;color:#334155;box-shadow:none}.tab[aria-selected=true]{background:#172554;color:#fff}.sec{text-align:right;animation:pop .35s both}.sec.off{display:none}.sec h3{display:none}.review-item{border:1px solid #e2e8f0;border-right:6px solid #94a3b8;border-radius:14px;padding:14px;margin:11px 0}.review-item.correct{border-right-color:#0f9f6e}.review-item.wrong{border-right-color:#d9364c}.ansline{display:flex;gap:10px;padding:8px 12px;border-radius:10px;margin-top:8px;line-height:2}.ansline b{white-space:nowrap}.confetti{position:fixed;top:-14px;width:8px;height:13px;z-index:9;pointer-events:none;animation:fall 3s ease-in forwards}@keyframes fall{to{transform:translateY(105vh) rotate(720deg)}}@keyframes pop{from{opacity:0;transform:translateY(14px) scale(.94)}}.mj svg{max-width:100%}@media(prefers-reduced-motion:reduce){*{animation:none!important}}@media print{.tabs,.confetti{display:none}.sec.off{display:block}.sec h3{display:block}*{-webkit-print-color-adjust:exact;print-color-adjust:exact;animation:none!important}}
</style></head><body><div class="watermark">@hamyarr_bot · ID: ${escapeHtml(meta.chat_id||'نامشخص')}</div><main class="wrap"><header class="top"><div><div class="brand">همیار بات | @hamyarr_bot</div><h2 style="margin:5px 0 6px">آزمون اختصاصی شما</h2><div class="muted" id="meta"></div><div class="muted">شناسه دانش‌آموز: <b>${escapeHtml(meta.chat_id||'نامشخص')}</b></div></div><div><div class="muted">زمان باقی‌مانده</div><div class="timer" id="timer">--:--</div></div></header>
<section class="top" id="progressCard"><div style="flex:1"><div id="progressText" class="muted"></div><div class="progress"><div class="bar" id="bar"></div></div></div><div class="muted" id="answered"></div></section><section class="card" id="exam"><div class="muted" id="number"></div><p class="qtitle qtext" id="question"></p><div class="opts" id="options"></div><div class="actions"><button class="secondary" id="prev">قبلی</button><button id="next">بعدی</button><button class="secondary" id="submit">پایان آزمون و مشاهده نتیجه</button></div><div class="confirm hidden" id="confirmBox"><div id="confirmText"></div><button id="confirmYes">بله، پایان آزمون</button><button class="secondary" id="confirmNo">ادامه آزمون</button></div></section><section class="card" id="navCard"><strong>رفتن به سؤال</strong><div class="nav" id="nav"></div></section><section class="card hidden" id="result"><div class="result"><div class="ring"><svg viewBox="0 0 36 36"><circle class="track" cx="18" cy="18" r="15.9155"/><circle id="arc" cx="18" cy="18" r="15.9155"/></svg><div id="pct">۰٪</div></div><h2 id="msg"></h2><div class="stats" id="stats"></div><p class="muted" id="typeSummary"></p><div class="tabs" id="tabs" role="tablist"></div><div id="review"></div></div><div class="actions"><button onclick="window.print()">🖨 چاپ نتیجه</button></div></section><footer class="muted footer"><div class="brand">همیار بات | @hamyarr_bot</div>این آزمون توسط دستیار هوشمند دانش‌آموز ایرانی ساخته شده است.<span class="chatid">Chat ID: ${escapeHtml(meta.chat_id||'نامشخص')}</span></footer></main>
<script>const DATA=${data};const DURATION_MIN=${minutes};</script>
<script>${EXAM_MATH_JS}${EXAM_APP_JS}</script>${MATHJAX_TAG}</body></html>`;
}
function buildTeacherPrintHtml(questions,meta,answerKey=false){
 const fa=n=>Number(n).toLocaleString('fa-IR');
 const src=(tag,cls,text)=>`<${tag} class="${cls} math-source" data-src="${escapeHtml(text)}">${escapeHtml(text)}</${tag}>`;
 // چیدمان گزینه‌ها بر اساس طول: چهارتایی، دوتایی یا زیر هم
 const layout=q=>{const len=Math.max(...[1,2,3,4].map(n=>String(q['option'+n]||'').replace(/\\[A-Za-z]+|[{}$^_]/g,'').length));return len<=12?'c4':len<=34?'c2':'c1'};
 const rows=questions.map((q,i)=>{const c=Number(q.correct_option);
  if(answerKey)return `<article class="q"><div class="num">${fa(i+1)}</div><div><div class="right"><b>گزینه ${FA_DIGITS[c]||'—'}:</b> ${src('span','',q['option'+c]||'')}</div>${q.explanation?src('div','explain',q.explanation):''}</div></article>`;
  return `<article class="q"><div class="num">${fa(i+1)}</div><div>${src('div','question',q.question||'')}<div class="opts ${layout(q)}">${[1,2,3,4].map(n=>`<div class="opt"><span class="lab">${FA_DIGITS[n]})</span>${src('span','',q['option'+n]||'')}</div>`).join('')}</div></div></article>`}).join('');
 const bubbles=`<section class="grid">${questions.map((q,i)=>`<div><b>${fa(i+1)}</b>${[1,2,3,4].map(n=>`<span class="${answerKey&&Number(q.correct_option)===n?'on':''}">${FA_DIGITS[n]}</span>`).join('')}</div>`).join('')}</section>`;
 const range=meta.chapter||(Array.isArray(meta.chapter_range)&&meta.chapter_range.length?`${meta.chapter_range[0]} تا ${meta.chapter_range.at(-1)}`:'همه فصل‌ها');
 const title=(answerKey?'پاسخ‌نامه‌ی ':'آزمون ')+escapeHtml(meta.subject||'');
 return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${SAHEL_FACE}${EXAM_MATH_CSS}
*{box-sizing:border-box}body{margin:0;background:#e5e7eb;color:#000;font-family:SahelX,Tahoma,sans-serif;font-size:11.5pt;line-height:1.9}.math{color:#000}
.bar{display:flex;gap:8px;justify-content:center;padding:10px}.bar button{font:inherit;padding:6px 18px;border:1px solid #111;border-radius:8px;background:#fff;cursor:pointer}
.sheet{width:210mm;min-height:297mm;margin:0 auto 20px;background:#fff;padding:12mm}
.head{border:1.5pt solid #000;border-radius:8px;overflow:hidden}.top{display:grid;grid-template-columns:1fr 1.4fr 1fr;align-items:center;text-align:center;padding:6px 10px;font-size:10pt}h1{margin:0;font-size:17pt}
.fields{display:grid;grid-template-columns:2fr 1fr 1fr 1fr;border-top:1pt solid #000}.fields div{padding:7px 10px;border-left:1pt solid #000;font-size:10pt}.fields div:last-child{border:0}
.note{font-size:9.5pt;margin:6px 2px}.list.two{column-count:2;column-gap:8mm;column-rule:.5pt solid #999}.two .opts.c4{grid-template-columns:1fr 1fr}.two .opts.c2{grid-template-columns:1fr}
.q{display:grid;grid-template-columns:8mm 1fr;gap:3mm;padding:8px 0;border-bottom:.5pt solid #bbb;break-inside:avoid}.q>div{min-width:0}.num{width:7mm;height:7mm;border:1pt solid #000;border-radius:50%;display:grid;place-items:center;font-size:10pt}
.question,.explain{white-space:pre-line;overflow-wrap:anywhere}.question{font-weight:bold}.opts{display:grid;gap:2px 5mm;margin-top:3px}.c4{grid-template-columns:repeat(4,1fr)}.c2{grid-template-columns:1fr 1fr}.opt{display:flex;gap:2mm;min-width:0;overflow-wrap:anywhere}.explain{font-size:10pt;color:#333}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:4px 6mm;margin:12px 0;break-inside:avoid;font-size:9pt}.grid div{display:flex;gap:1.5mm;align-items:center}.grid b{width:6mm}.grid span{width:5.5mm;height:5.5mm;border:.8pt solid #000;border-radius:50%;display:grid;place-items:center;font-size:8pt}.grid span.on{background:#000;color:#fff}
.foot{text-align:center;font-size:8.5pt;margin-top:10px}
@page{size:A4;margin:12mm 12mm 14mm;@bottom-center{content:"صفحه " counter(page,persian) " از " counter(pages,persian);font-size:9pt}}
@media print{body{background:#fff}.bar{display:none}.sheet{width:auto;min-height:0;margin:0;padding:0}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body><div class="bar"><button onclick="window.print()">چاپ یا ذخیره PDF</button><button onclick="document.querySelector('.list').classList.toggle('two')">یک / دو ستونه</button></div><main class="sheet">
<header class="head"><div class="top"><div>پایه: ${escapeHtml(meta.grade||'')}<br>تعداد سؤال: ${fa(questions.length)}</div><h1>${title}</h1><div>محدوده: ${escapeHtml(range)}</div></div>${answerKey?'':'<div class="fields"><div>نام و نام خانوادگی:</div><div>کلاس:</div><div>تاریخ:</div><div>نمره:</div></div>'}</header>
${answerKey?bubbles:'<p class="note">هر سؤال فقط یک گزینه‌ی درست دارد. پاسخ را در پاسخ‌برگ پایان آزمون مشخص کنید.</p>'}
<div class="list">${rows}</div>${answerKey?'':'<h3>پاسخ‌برگ</h3>'+bubbles}
<footer class="foot">همیار بات | @hamyarr_bot — شناسه: ${escapeHtml(meta.chat_id||'')}</footer></main>
<script>${EXAM_MATH_JS}
document.querySelectorAll('.math-source').forEach(function(el){rich(el,el.getAttribute('data-src'))});
</script>${MATHJAX_TAG}</body></html>`;
}

async function adminApi(req,env,url){
  if(!env.ADMIN_DASHBOARD_KEY||req.headers.get('X-Admin-Key')!==env.ADMIN_DASHBOARD_KEY)return json({error:'دسترسی غیرمجاز'},401);
  const path=url.pathname.split('/').pop(),q='%'+(url.searchParams.get('q')||'').slice(0,80)+'%';
  if(path==='question-bank-template'&&req.method==='GET')return new Response(null,{status:302,headers:{location:'/question-bank-template.xlsx'}});
  if(path==='questions-import'&&req.method==='POST')return importQuestionFile(req,env);
  if(path==='questions'&&req.method==='GET'){
    const r=await env.DB.prepare("SELECT id,grade,subject,chapter,section,difficulty,question,correct_option,created_at FROM quiz_questions WHERE grade LIKE ? OR subject LIKE ? OR chapter LIKE ? OR section LIKE ? OR question LIKE ? ORDER BY id DESC LIMIT 200").bind(q,q,q,q,q).all();
    const count=await env.DB.prepare('SELECT COUNT(*) AS n FROM quiz_questions').first();return json({items:r.results,total:count?.n||0});
  }
  if(path==='question-filters'&&req.method==='GET'){
    const fields=['grade','subject','chapter','section','difficulty'],filters={};
    for(let i=0;i<fields.length;i++){const f=fields[i],clauses=[],values=[];for(const prior of fields.slice(0,i)){const v=String(url.searchParams.get(prior)||'').trim();if(v){clauses.push(`${prior}=?`);values.push(v)}}const sql=`SELECT DISTINCT ${f} AS value FROM quiz_questions ${clauses.length?'WHERE '+clauses.join(' AND '):''} ORDER BY ${f}`;const rows=await env.DB.prepare(sql).bind(...values).all();filters[f]=(rows.results||[]).map(x=>x.value).filter(Boolean);if(f==='chapter')sortChapters(filters[f])}
    return json({filters});
  }
  if(path==='exam-generate'&&req.method==='POST'){
    let body;try{body=await req.json()}catch{return json({error:'درخواست نامعتبر است.'},400)}
    const fields=['grade','subject','chapter','section','difficulty'],selected={};for(const f of fields)selected[f]=String(body[f]||'').trim();
    if(!selected.grade||!selected.subject)return json({error:'انتخاب پایه و درس الزامی است.'},400);
    const count=Number(body.count||10),duration=Number(body.duration_minutes||30);if(!Number.isInteger(count)||count<1||count>20)return json({error:'تعداد سؤال باید بین ۱ تا ۲۰ باشد.'},400);if(!Number.isInteger(duration)||duration<1||duration>300)return json({error:'زمان آزمون باید بین ۱ تا ۳۰۰ دقیقه باشد.'},400);
    const clauses=[],values=[];for(const f of fields){if(selected[f]){clauses.push(`${f}=?`);values.push(selected[f])}}
    const rows=await env.DB.prepare(`SELECT id,grade,subject,chapter,section,difficulty,question,option1,option2,option3,option4,correct_option,explanation FROM quiz_questions WHERE ${clauses.join(' AND ')}`).bind(...values).all();const pool=uniqueQuestions(rows.results||[]);
    if(pool.length<count)return json({error:`برای این محدوده فقط ${pool.length} سؤال موجود است؛ تعداد درخواستی ${count} سؤال است.`,available:pool.length},422);
    for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}const chosen=pool.slice(0,count),meta={...selected,duration_minutes:duration};const document=buildOfflineExamHtml(chosen,meta);
    await log(env,null,'offline_exam_generated',`grade=${selected.grade}; subject=${selected.subject}; count=${count}`);
    return new Response(document,{headers:{'content-type':'text/html; charset=utf-8','content-disposition':`attachment; filename="hamyar-exam.html"`,'cache-control':'no-store','x-exam-question-count':String(count)}});
  }
  if(path==='questions'&&req.method==='DELETE'){
    const id=Number(url.searchParams.get('id'));if(!Number.isSafeInteger(id)||id<=0)return json({error:'شناسه سؤال نامعتبر است.'},400);
    const r=await env.DB.prepare('DELETE FROM quiz_questions WHERE id=?').bind(id).run();if(!(r.meta?.changes>0))return json({error:'سؤال پیدا نشد.'},404);
    await log(env,null,'question_deleted',String(id));return json({ok:true});
  }
  if(path==='questions-bulk-delete'&&req.method==='POST'){
    let b;try{b=await req.json()}catch{return json({error:'درخواست نامعتبر است.'},400)}
    const grade=String(b.grade||'').trim(),subject=String(b.subject||'').trim(),chapter=String(b.chapter||'').trim(),section=String(b.section||'').trim();
    if(!grade&&!subject&&!chapter&&!section)return json({error:'برای حذف گروهی حداقل یک فیلتر مشخص کنید.'},400);
    const clauses=[],args=[];for(const [k,v] of Object.entries({grade,subject,chapter,section}))if(v){clauses.push(k+'=?');args.push(v)}
    const r=await env.DB.prepare('DELETE FROM quiz_questions WHERE '+clauses.join(' AND ')).bind(...args).run();await log(env,null,'question_bulk_deleted',JSON.stringify({grade,subject,chapter,section,count:r.meta?.changes||0}));return json({ok:true,deleted:r.meta?.changes||0});
  }
  if(path==='withdrawals'&&req.method==='GET'){const r=await env.DB.prepare("SELECT w.id,w.chat_id,w.amount,w.full_card_number,w.cardholder_name,w.status,w.created_at,w.reviewed_at,w.receipt_sent_at,u.first_name,u.username FROM withdrawals w LEFT JOIN users u USING(chat_id) ORDER BY CASE WHEN w.status='pending' THEN 0 WHEN w.status='paid_pending_send' THEN 1 ELSE 2 END,w.id DESC LIMIT 300").all();return json({items:r.results||[]})}
  if(path==='withdrawal-action'&&req.method==='POST'){
    const ct=req.headers.get('content-type')||'';let body={},file=null;if(ct.includes('multipart/form-data')){const form=await req.formData();body={id:form.get('id'),action:form.get('action')};file=form.get('file')}else{try{body=await req.json()}catch{return json({error:'درخواست نامعتبر است.'},400)}}
    const id=Number(body.id),action=String(body.action||'');if(!Number.isSafeInteger(id)||id<=0)return json({error:'شناسه تسویه معتبر نیست.'},400);const w=await env.DB.prepare('SELECT * FROM withdrawals WHERE id=?').bind(id).first();if(!w)return json({error:'درخواست تسویه پیدا نشد.'},404);
    if(action==='reject'){if(w.status!=='pending')return json({error:'فقط درخواست در انتظار قابل رد است.'},409);const r=await env.DB.prepare("UPDATE withdrawals SET status='rejected',reviewed_at=? WHERE id=? AND status='pending'").bind(now(),id).run();if(!(r.meta?.changes>0))return json({error:'درخواست هم‌زمان بررسی شده است.'},409);await env.DB.prepare('UPDATE users SET referral_credit=referral_credit+? WHERE chat_id=?').bind(Number(w.amount),String(w.chat_id)).run();await send(env,w.chat_id,'درخواست تسویه رد شد و مبلغ به اعتبار شما بازگشت.');return json({ok:true})}
    if(action==='paid'&&file&&typeof file.arrayBuffer==='function'){if(!['image/jpeg','image/png'].includes(String(file.type||'')))return json({error:'فقط تصویر JPG یا PNG فیش پذیرفته می‌شود.'},400);if(file.size>1500*1024)return json({error:'حجم تصویر فیش حداکثر ۱٫۵ مگابایت است تا در پایگاه داده ذخیره شود.'},413);if(w.status!=='pending'&&w.status!=='paid_pending_send')return json({error:'این درخواست قبلاً نهایی شده است.'},409);const bytes=new Uint8Array(await file.arrayBuffer());const savedUpdate=await env.DB.prepare("UPDATE withdrawals SET status='paid_pending_send',reviewed_at=COALESCE(reviewed_at,?),receipt_blob=?,receipt_mime=?,admin_note='فیش توسط مدیر بارگذاری شد' WHERE id=? AND status IN ('pending','paid_pending_send')").bind(now(),bytes,String(file.type),id).run();if(!(savedUpdate.meta?.changes>0))return json({error:'وضعیت درخواست تغییر کرده است؛ فهرست را تازه‌سازی کنید.'},409);}
    if(action==='send_receipt'&&w.status!=='paid_pending_send'&&w.status!=='paid')return json({error:'ابتدا درخواست را با بارگذاری فیش پرداخت‌شده کنید.'},409);
    if(action==='paid'&&!file)return json({error:'تصویر فیش را انتخاب کنید.'},400);
    const saved=await env.DB.prepare('SELECT receipt_blob,receipt_mime FROM withdrawals WHERE id=?').bind(id).first();if(!saved?.receipt_blob)return json({error:'فیش ذخیره‌شده‌ای برای ارسال وجود ندارد.'},404);
    try{const mime=saved.receipt_mime||'image/jpeg',ext=mime==='image/png'?'png':'jpg';await sendBinaryPhoto(env,w.chat_id,saved.receipt_blob,`hamyar-withdrawal-${id}.${ext}`,`✅ تسویه همیار به مبلغ ${Number(w.amount).toLocaleString('fa-IR')} تومان انجام شد.\nفیش واریزی پیوست شده است.`,mime);await env.DB.prepare("UPDATE withdrawals SET status='paid',receipt_sent_at=?,reviewed_at=COALESCE(reviewed_at,?) WHERE id=?").bind(now(),now(),id).run();await log(env,w.chat_id,'withdrawal_paid',`withdrawal_id=${id}; amount=${w.amount}`);return json({ok:true,sent:true})}catch(e){return json({error:'فیش ذخیره شد اما ارسال به کاربر ناموفق بود: '+String(e.message||e).slice(0,180),retry:true},502)}
  }
  if(path==='payment-settings'&&req.method==='GET'){
    const r=await env.DB.prepare("SELECT key,value FROM bot_settings WHERE key IN ('payment_method','payment_card','payment_holder')").all();const settings={payment_method:'bale',payment_card:'',payment_holder:''};for(const x of r.results||[])settings[x.key]=x.value;return json({settings});
  }
  if(path==='payment-settings'&&req.method==='POST'){
    let b;try{b=await req.json()}catch{return json({error:'درخواست نامعتبر است.'},400)}const method=String(b.payment_method||'');const card=String(b.payment_card||'').replace(/[\s-]/g,'');const holder=String(b.payment_holder||'').trim();if(!['bale','card'].includes(method))return json({error:'روش پرداخت معتبر نیست.'},400);if(method==='card'&&(!/^\d{16}$/.test(card)||!holder||holder.length>100))return json({error:'برای کارت‌به‌کارت، شماره کارت ۱۶ رقمی و نام دارنده کارت الزامی است.'},400);await env.DB.batch([env.DB.prepare(UPSERT_SETTING).bind('payment_method',method),env.DB.prepare(UPSERT_SETTING).bind('payment_card',card),env.DB.prepare(UPSERT_SETTING).bind('payment_holder',holder)]);await log(env,null,'payment_settings_updated',`method=${method}`);return json({ok:true});
  }
  if(path==='stats')return json(await stats(env));
  if(path==='motivations'&&req.method==='GET'){
    const r=await env.DB.prepare('SELECT id,text,display_order,created_at FROM motivations ORDER BY display_order,id').all();
    return json({items:r.results});
  }
  if(path==='motivations'&&req.method==='POST'){
    let body;try{body=await req.json()}catch{return json({error:'درخواست نامعتبر'},400)}
    const action=String(body.action||''),id=Number(body.id||0),textValue=String(body.text||'').trim(),ord=Number(body.display_order??0);
    if(!Number.isInteger(ord)||ord<0||ord>1000000)return json({error:'ترتیب پیام باید عدد صحیح بین صفر تا یک میلیون باشد.'},400);
    if(action==='create'){
      if(!textValue||textValue.length>1000)return json({error:'متن پیام باید بین ۱ تا ۱۰۰۰ نویسه باشد.'},400);
      await env.DB.prepare('INSERT INTO motivations(text,created_at,display_order) VALUES(?,?,?)').bind(textValue,now(),ord).run();
    }else if(action==='update'){
      if(!Number.isSafeInteger(id)||id<=0||!textValue||textValue.length>1000)return json({error:'شناسه یا متن پیام معتبر نیست.'},400);
      await env.DB.prepare('UPDATE motivations SET text=?,display_order=? WHERE id=?').bind(textValue,ord,id).run();
    }else if(action==='delete'){
      if(!Number.isSafeInteger(id)||id<=0)return json({error:'شناسه پیام معتبر نیست.'},400);
      await env.DB.prepare('DELETE FROM motivations WHERE id=?').bind(id).run();
    }else return json({error:'عملیات پیام انگیزشی نامعتبر است.'},400);
    await log(env,null,'motivation_admin_change',action);
    return json({ok:true});
  }
  if(path==='content-order'&&req.method==='POST'){
    let body;try{body=await req.json()}catch{return json({error:'درخواست نامعتبر'},400)}
    const scope=String(body.scope||'file'),id=Number(body.id||0),order=Number(body.display_order);
    if(!Number.isFinite(order)||order<0||order>1000000)return json({error:'ترتیب باید عددی بین صفر تا یک میلیون باشد.'},400);
    let r;
    if(scope==='file'){
      if(!Number.isSafeInteger(id)||id<=0)return json({error:'شناسه محتوا معتبر نیست.'},400);
      r=await env.DB.prepare('UPDATE notes SET display_order=? WHERE id=?').bind(Math.floor(order),id).run();
    }else if(scope==='subject'||scope==='chapter'){
      const kind=String(body.kind||''),grade=String(body.grade||''),field=String(body.field||''),subject=String(body.subject||''),chapter=String(body.chapter||'');
      if(!['note','sample'].includes(kind)||!GRADES.includes(grade)||!subject)return json({error:'مشخصات دسته محتوا ناقص است.'},400);
      if(scope==='subject')r=await env.DB.prepare('UPDATE notes SET subject_order=? WHERE kind=? AND grade=? AND field=? AND subject=?').bind(Math.floor(order),kind,grade,field,subject).run();
      else {if(!chapter)return json({error:'نام فصل مشخص نشده است.'},400);r=await env.DB.prepare('UPDATE notes SET chapter_order=? WHERE kind=? AND grade=? AND field=? AND subject=? AND chapter=?').bind(Math.floor(order),kind,grade,field,subject,chapter).run();}
    }else return json({error:'نوع ترتیب نامعتبر است.'},400);
    if(!(r.meta?.changes>0))return json({error:'محتوا پیدا نشد.'},404);
    await log(env,null,'content_order_changed',`scope=${scope}; id=${id}; order=${Math.floor(order)}`);
    return json({ok:true,updated:r.meta.changes});
  }
  if(path==='user-action'&&req.method==='POST'){
    let body;try{body=await req.json()}catch{return json({error:'درخواست نامعتبر'},400)}
    const id=String(body.chat_id||'');if(!id)return json({error:'شناسه کاربر الزامی است.'},400);
    if(body.action==='delete'){await deleteUserData(env,id);return json({ok:true})}
    if(body.action==='activate'){const days=Math.max(1,Math.min(3650,Number(body.days||30)));await activate(env,id,days);return json({ok:true})}
    if(body.action==='cancel'){await env.DB.batch([env.DB.prepare('UPDATE subscriptions SET is_active=0,updated_at=? WHERE chat_id=?').bind(now(),id),env.DB.prepare('UPDATE grade_subscriptions SET is_active=0,updated_at=? WHERE chat_id=?').bind(now(),id)]);return json({ok:true})}
    return json({error:'عملیات نامعتبر'},400);
  }
  if(path==='payment-review'&&req.method==='POST'){
    let body;try{body=await req.json()}catch{return json({error:'درخواست نامعتبر'},400)}
    const id=Number(body.id),decision=body.decision;
    if(!Number.isSafeInteger(id)||!['approve','reject'].includes(decision))return json({error:'اطلاعات بررسی نامعتبر است.'},400);
    const p=await env.DB.prepare("SELECT * FROM payments WHERE id=? AND status='pending' AND COALESCE(gateway,'manual')<>'bale'").bind(id).first();
    if(!p)return json({error:'پرداخت در انتظار بررسی پیدا نشد.'},404);
    if(decision==='reject'){
      const r=await env.DB.prepare("UPDATE payments SET status='rejected',reviewed_at=? WHERE id=? AND status='pending'").bind(now(),id).run();
      if(!(r.meta?.changes>0))return json({error:'پرداخت هم‌زمان بررسی شده است.'},409);
      await send(env,p.chat_id,'پرداخت شما تأیید نشد.');
      return json({ok:true});
    }
    const days=Math.max(1,Math.min(3650,Number(env.SUBSCRIPTION_DAYS||30))),gradePurchase=['grade','grade_bundle'].includes(p.purchase_type),grades=gradePurchase?String(p.purchase_grade||'').split('|').filter(g=>GRADES.includes(g)):[];
    const old=!gradePurchase?await env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=? AND is_active=1').bind(String(p.chat_id)).first():null;
    const base=old?.expires_at&&Date.parse(old.expires_at)>Date.now()?Date.parse(old.expires_at):Date.now();let expiry=new Date(base+days*86400000).toISOString();const token=crypto.randomUUID();
    const statements=[env.DB.prepare("UPDATE payments SET status='approved',reviewed_at=?,review_token=? WHERE id=? AND status='pending'").bind(now(),token,id)];
    if(gradePurchase){if(!grades.length)return json({error:'پایه خرید معتبر نیست.'},400);const expiries=await appendGradeSubscriptionStatements(env,statements,p.chat_id,grades,days,id,token);expiry=expiries.sort().at(-1)||expiry;}else statements.push(env.DB.prepare("INSERT INTO subscriptions(chat_id,expires_at,is_active,reminded_3d,updated_at) SELECT ?,?,1,0,? WHERE EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?) ON CONFLICT(chat_id) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,reminded_3d=0,updated_at=excluded.updated_at").bind(String(p.chat_id),expiry,now(),id,token));
    statements.push(env.DB.prepare("UPDATE users SET referral_credit=referral_credit+(CASE WHEN user_type='teacher' THEN 100000 ELSE 50000 END) WHERE chat_id=(SELECT inviter_id FROM referrals WHERE invitee_id=? AND purchased=0 AND credited=0) AND EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?)").bind(String(p.chat_id),id,token));statements.push(env.DB.prepare("UPDATE referrals SET purchased=1,credited=1 WHERE invitee_id=? AND purchased=0 AND EXISTS(SELECT 1 FROM payments WHERE id=? AND status='approved' AND review_token=?)").bind(String(p.chat_id),id,token));const results=await env.DB.batch(statements);
    if(!(results?.[0]?.meta?.changes>0))return json({error:'پرداخت هم‌زمان بررسی شده است.'},409);
    await send(env,p.chat_id,'پرداخت شما تأیید شد و اشتراک فعال شد.');
    await menu(env,p.chat_id);
    return json({ok:true});
  }
  if(path==='receipt'&&req.method==='GET'){
    const id=Number(url.searchParams.get('id'));
    if(!Number.isSafeInteger(id)||id<=0)return json({error:'شناسه فیش نامعتبر است.'},400);
    const p=await env.DB.prepare("SELECT receipt_file_id,receipt_type FROM payments WHERE id=? AND status='pending' AND COALESCE(gateway,'manual')<>'bale'").bind(id).first();
    if(!p?.receipt_file_id)return json({error:'فیشی برای این پرداخت ثبت نشده است.'},404);
    try{const bytes=await getSoroushFile(env,p.receipt_file_id);const type=p.receipt_type==='document'?'application/pdf':'image/jpeg';return new Response(bytes,{headers:{'content-type':type,'content-disposition':'inline','cache-control':'no-store'}})}catch(e){return json({error:'دریافت فیش از سروش ناموفق بود: '+String(e).slice(0,160)},502)}
  }
  if(path==='export-questions-xlsx'&&req.method==='GET'){
    const rows=await env.DB.prepare('SELECT id,grade,subject,chapter,section,difficulty,question,option1,option2,option3,option4,correct_option,explanation,created_at FROM quiz_questions ORDER BY grade,subject,chapter,section,id').all();
    const headers=['شناسه','پایه','درس','فصل','بخش','سختی','سؤال','گزینه ۱','گزینه ۲','گزینه ۳','گزینه ۴','گزینه صحیح','پاسخ تشریحی','تاریخ ثبت'];
    const data=[headers,...(rows.results||[]).map(r=>[r.id,r.grade,r.subject,r.chapter,r.section,r.difficulty,r.question,r.option1,r.option2,r.option3,r.option4,r.correct_option,r.explanation,r.created_at])];
    const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet(data);ws['!cols']=headers.map((_,i)=>({wch:[10,12,20,20,20,12,55,30,30,30,30,14,50,24][i]}));XLSX.utils.book_append_sheet(wb,ws,'بانک سؤالات');
    const bytes=XLSX.write(wb,{type:'array',bookType:'xlsx'});
    return new Response(bytes,{headers:{'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':'attachment; filename="hamyar-question-bank.xlsx"','cache-control':'no-store','x-question-count':String(rows.results?.length||0)}});
  }
  if(path==='export-users'||path==='export-activity'||path==='export-payments'){
    const rows=path==='export-users'
      ?(await env.DB.prepare("SELECT u.chat_id,u.first_name,u.username,u.user_type,u.grade,u.field,u.referral_credit,u.created_at,u.last_seen,s.expires_at,s.is_active FROM users u LEFT JOIN subscriptions s USING(chat_id) ORDER BY u.created_at DESC").all()).results
      :path==='export-payments'
      ?(await env.DB.prepare("SELECT id,chat_id,amount,status,gateway,payment_ref,tracking_code,transaction_id,created_at,reviewed_at,bale_chat_id FROM payments ORDER BY id DESC").all()).results
      :(await env.DB.prepare("SELECT id,created_at,chat_id,event,detail,severity FROM activity_log ORDER BY id DESC").all()).results;
    const cols=path==='export-users'?['chat_id','first_name','username','user_type','grade','field','referral_credit','created_at','last_seen','expires_at','is_active']:path==='export-payments'?['id','chat_id','amount','status','gateway','payment_ref','tracking_code','transaction_id','created_at','reviewed_at','bale_chat_id']:['id','created_at','chat_id','event','detail','severity'];
    const csv=[cols.join(','),...rows.map(r=>cols.map(k=>'"'+String(r[k]??'').replace(/"/g,'""')+'"').join(','))].join('\r\n');
    return new Response('\ufeff'+csv,{headers:{'content-type':'text/csv; charset=utf-8','content-disposition':`attachment; filename="${path}.csv"`,'cache-control':'no-store'}});
  }
  let rows=[];
  if(path==='activity'){
    let r=await env.DB.prepare('SELECT created_at,chat_id,event,detail,severity FROM activity_log WHERE chat_id LIKE ? OR event LIKE ? OR detail LIKE ? ORDER BY id DESC LIMIT 200').bind(q,q,q).all();
    rows=r.results.map(x=>[x.created_at,x.chat_id,x.event,x.detail,x.severity]);
  }else if(path==='users'){
    let r=await env.DB.prepare('SELECT u.chat_id,u.first_name,u.username,u.user_type,u.grade,u.field,s.expires_at,u.last_seen,COALESCE(u.referral_credit,0) referral_credit,s.is_active FROM users u LEFT JOIN subscriptions s USING(chat_id) WHERE u.chat_id LIKE ? OR u.first_name LIKE ? OR u.username LIKE ? ORDER BY u.created_at DESC LIMIT 200').bind(q,q,q).all();
    rows=r.results.map(x=>[x.chat_id,x.first_name,x.username,x.user_type,x.grade,x.field,x.expires_at||'—',x.last_seen||'—',x.referral_credit,x.is_active? 'فعال':'غیرفعال']);
  }else if(path==='payments'){
    let r=await env.DB.prepare('SELECT id,chat_id,amount,status,created_at,gateway,payment_ref,tracking_code,transaction_id,bale_chat_id FROM payments WHERE chat_id LIKE ? OR status LIKE ? OR tracking_code LIKE ? OR transaction_id LIKE ? ORDER BY id DESC LIMIT 200').bind(q,q,q,q).all();
    rows=r.results.map(x=>[x.id,x.chat_id,x.amount,x.status,x.created_at,x.gateway,x.payment_ref||'',x.tracking_code||'',x.transaction_id||'',x.bale_chat_id||'']);
  }else if(path==='notes'){
    let r=await env.DB.prepare('SELECT id,title,kind,grade,subject,chapter,created_at,display_order,subject_order,chapter_order FROM notes WHERE title LIKE ? OR subject LIKE ? OR chapter LIKE ? ORDER BY display_order,id DESC LIMIT 200').bind(q,q,q).all();
    rows=r.results.map(x=>[x.id,x.title,x.kind,x.grade,x.subject,x.chapter,x.created_at,x.display_order,x.subject_order,x.chapter_order]);
  }else return json({error:'مسیر نامعتبر'},404);
  return json({items:rows});
}

const UPSERT_SETTING="INSERT INTO bot_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value";
const ALLOWED=['message','callback_query'];
async function webhookOn(env){let r=await env.DB.prepare("SELECT value FROM bot_settings WHERE key='webhook_active'").first();return r?.value==='1'}
// پردازش آپدیت‌ها: چت‌های مختلف موازی، پیام‌های هر چت به‌ترتیب
async function processUpdates(env,list){
  const groups=new Map();let failed=false;
  for(const u of list){const m=u.callback_query?.message||u.message;const k=String(m?.chat?.id??'x');if(!groups.has(k))groups.set(k,[]);groups.get(k).push(u)}
  await Promise.all([...groups.values()].map(async g=>{for(const u of g){try{if(u.callback_query)await handleCallback(env,u.callback_query);else if(u.message)await handleMessage(env,u.message)}catch(e){failed=true;await log(env,null,'update_exception',String(e),'error')}}}));
  return !failed;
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
        for(const u of list)await enqueueWebhookUpdate(env,u);
        await drainPendingChats(env);
        for(const u of list)offset=Math.max(offset,Number(u.update_id)+1);
        await env.DB.prepare(UPSERT_SETTING).bind('update_offset',String(offset)).run();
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
    const target=faDate(new Date(Date.now()+3*86400000));
    const due=await env.DB.prepare("SELECT s.chat_id FROM subscriptions s WHERE s.is_active=1 AND s.reminded_3d=0 AND date(s.expires_at,'+3 hours','+30 minutes')=? LIMIT ?").bind(target,room()).all();
    await Promise.all(due.results.map(async x=>{const r=await send(env,x.chat_id,'⏰ فقط ۳ روز تا پایان اشتراک همیار باقی مانده است.');if(r?.ok)await env.DB.prepare('UPDATE subscriptions SET reminded_3d=1 WHERE chat_id=?').bind(x.chat_id).run()}));
  }
  const n=room();if(n<=0)return;
  const users=await env.DB.prepare("SELECT u.chat_id FROM users u WHERE u.is_approved=1 AND u.is_blocked=0 AND NOT EXISTS(SELECT 1 FROM daily_sends d WHERE d.chat_id=u.chat_id AND d.send_date=? AND d.kind='morning') LIMIT ?").bind(today,n).all();
  if(!users.results.length)return;
  const mot=await env.DB.prepare('SELECT text FROM daily_motivation_content WHERE send_date=?').bind(today).first();
  const fallbackMot=await env.DB.prepare('SELECT text FROM motivations ORDER BY display_order,id LIMIT 1').first();
  const text='🌱 پیام انگیزشی امروز\n\n'+(mot?.text||fallbackMot?.text||'هر روز فرصتی تازه برای پیشرفت است.');
  const sent=await Promise.all(users.results.map(async u=>({chat_id:u.chat_id,result:await send(env,u.chat_id,text)})));
  const successful=sent.filter(x=>x.result?.ok);
  if(successful.length)await env.DB.batch(successful.map(u=>env.DB.prepare("INSERT OR IGNORE INTO daily_sends(chat_id,send_date,kind) VALUES(?,?,'morning')").bind(u.chat_id,today)));
}
// ثبت/تغییر حالت اتصال: /setup  (webhook)  یا  /setup?mode=poll
async function setup(req,env,url){
  const k=req.headers.get('X-Admin-Key')||url.searchParams.get('key');
  if(!env.ADMIN_DASHBOARD_KEY||k!==env.ADMIN_DASHBOARD_KEY)return json({error:'دسترسی غیرمجاز'},401);
  if(url.searchParams.get('mode')==='poll'){const r=await api(env,'deleteWebhook',{});await env.DB.prepare(UPSERT_SETTING).bind('webhook_active','0').run();return json({mode:'polling',result:r})}
  const secret=env.WEBHOOK_SECRET;
  if(!secret || !/^[A-Za-z0-9_-]{24,128}$/.test(secret))return json({error:'ابتدا WEBHOOK_SECRET با حداقل 24 نویسه از حروف و اعداد و _ و - در تنظیمات Worker ثبت کنید.'},400);
  const hook=`${url.origin}/webhook/${secret}`;
  const r=await api(env,'setWebhook',{url:hook,allowed_updates:ALLOWED,secret_token:secret});
  if(!r.ok)await api(env,'deleteWebhook',{});
  await env.DB.prepare(UPSERT_SETTING).bind('webhook_active',r.ok?'1':'0').run();
  return json({mode:r.ok?'webhook':'polling (setWebhook ناموفق بود؛ حالت polling فعال می‌ماند)',webhook_url:hook.replace(/\/webhook\/.+$/,'/webhook/***'),result:r})
}
// صف پایدار وب‌هوک: از پردازش دوباره update و تداخل پیام‌های یک گفتگو جلوگیری می‌کند.
async function enqueueWebhookUpdate(env,u){
  const m=u.callback_query?.message||u.message;
  const cid=m?.chat?.id;
  if(!cid)return false;
  await env.DB.prepare("INSERT OR IGNORE INTO incoming_updates(update_id,chat_id,payload,status,lease_until,created_at) VALUES(?,?,?,'pending',0,?)")
    .bind(Number(u.update_id),String(cid),JSON.stringify(u),now()).run();
  return true;
}
async function drainChatQueue(env,cid){
  let lease=Date.now()+15*60*1000;
  const lock=await env.DB.prepare("INSERT INTO chat_locks(chat_id,lease_until) VALUES(?,?) ON CONFLICT(chat_id) DO UPDATE SET lease_until=excluded.lease_until WHERE chat_locks.lease_until<?")
    .bind(String(cid),lease,Date.now()).run();
  if(!(lock.meta?.changes>0))return;
  try{
    for(let i=0;i<30;i++){
      const row=await env.DB.prepare("SELECT update_id,payload FROM incoming_updates WHERE chat_id=? AND (status='pending' OR (status='processing' AND lease_until<?)) ORDER BY update_id LIMIT 1")
        .bind(String(cid),Date.now()).first();
      if(!row)break;
      const refreshedLease=Date.now()+15*60*1000;
      const refreshed=await env.DB.prepare("UPDATE chat_locks SET lease_until=? WHERE chat_id=? AND lease_until=?").bind(refreshedLease,String(cid),lease).run();
      if(!(refreshed.meta?.changes>0))break;
      lease=refreshedLease;
      const itemLease=Date.now()+15*60*1000;
      const claim=await env.DB.prepare("UPDATE incoming_updates SET status='processing',lease_until=? WHERE update_id=? AND (status='pending' OR (status='processing' AND lease_until<?))")
        .bind(itemLease,row.update_id,Date.now()).run();
      if(!(claim.meta?.changes>0))continue;
      try{
        const update=JSON.parse(row.payload);
        const ok=await processUpdates(env,[update]);
        if(!ok)throw Error('پردازش update با خطا مواجه شد');
        await env.DB.prepare("UPDATE incoming_updates SET status='done',lease_until=0,processed_at=? WHERE update_id=?").bind(now(),row.update_id).run();
      }catch(e){
        await env.DB.prepare("UPDATE incoming_updates SET status=CASE WHEN attempts+1>=5 THEN 'failed' ELSE 'pending' END,lease_until=0,attempts=attempts+1 WHERE update_id=?").bind(row.update_id).run();
        await log(env,cid,'queued_update_error',String(e),'error');
        break;
      }
    }
  }finally{
    await env.DB.prepare("UPDATE chat_locks SET lease_until=0 WHERE chat_id=? AND lease_until=?").bind(String(cid),lease).run();
  }
}
async function drainPendingChats(env){
  const rows=await env.DB.prepare("SELECT DISTINCT chat_id FROM incoming_updates WHERE status='pending' OR (status='processing' AND lease_until<?) ORDER BY created_at LIMIT 20").bind(Date.now()).all();
  for(const r of rows.results||[])await drainChatQueue(env,r.chat_id);
}
async function webhook(req,env,ctx,url){
  const secret=env.WEBHOOK_SECRET;
  if(!secret || String(secret).length<24)return json({ok:false,error:'WEBHOOK_SECRET باید حداقل 24 نویسه و در تنظیمات Worker ثبت شده باشد.'},503);
  let got='';
  try{got=url.pathname.split('/')[2]?decodeURIComponent(url.pathname.split('/')[2]):(req.headers.get('X-Webhook-Secret')||req.headers.get('X-Telegram-Bot-Api-Secret-Token')||'')}catch{return json({ok:false},403)}
  if(got!==secret)return json({ok:false},403);
  let u;try{u=await req.json()}catch{return json({ok:false},400)}
  if(!u || (!u.message && !u.callback_query) || !Number.isSafeInteger(Number(u.update_id)))return json({ok:false,error:'ساختار update نامعتبر است.'},400);
  if(u.callback_query){u.callback_query.__acknowledged=true;ctx.waitUntil(api(env,'answerCallbackQuery',{callback_query_id:u.callback_query.id}));}
  await enqueueWebhookUpdate(env,u);
  const chatId=String((u.callback_query?.message||u.message)?.chat?.id||'');
  if(chatId)ctx.waitUntil(drainChatQueue(env,chatId));
  return json({ok:true});
}
export default {
  async fetch(req,env0,ctx){
    const env={...env0,__ctx:ctx,__calls:0};let url=new URL(req.url);
    if(url.pathname==='/health'||url.pathname==='/')return json({ok:true,service:'hamyar-cloudflare-worker',time:now()});
    if(url.pathname.startsWith('/admin/api/'))return adminApi(req,env,url);
    if(url.pathname==='/admin')return env.ASSETS.fetch(new Request(new URL('/index.html',url.origin),req));
    if(url.pathname==='/setup')return setup(req,env,url);
    if(url.pathname==='/setup-bale')return setupBale(req,env,url);
    if(req.method==='POST'&&url.pathname.startsWith('/bale-webhook/'))return baleUpdate(req,env,url);
    if(req.method==='POST'&&(url.pathname==='/webhook'||url.pathname.startsWith('/webhook/')))return webhook(req,env,ctx,url);
    return json({error:'not found'},404)
  },
  async scheduled(event,env0,ctx){
    const env={...env0,__ctx:ctx,__calls:0};
    ctx.waitUntil((async()=>{try{await drainPendingChats(env)}catch(e){await log(env,null,'queue_error',String(e),'error')}try{await poll(env)}catch(e){await log(env,null,'poll_error',String(e),'error')}try{await tick(env)}catch(e){await log(env,null,'tick_error',String(e),'error')}})());
  }
};
