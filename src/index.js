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
async function showTools(env,cid,mid){
  const b=[
    [btn('🧩 ادغام چند PDF','t:merge')],
    [btn('✂️ تقطیع PDF با تعیین صفحات متنی','t:split')],
    [btn('🖼 تبدیل عکس به PDF','t:img2pdf')],
    [btn('📄 تبدیل PDF به عکس','t:pdf2img')],
    [btn('🌐 ترجمه متن','t:translate')],
    [btn('🏠 منوی اصلی','m:home')]
  ];
  const text='🛠 ابزارهای همیار\n\nیکی از ابزارها را انتخاب کنید.\n\n✂️ در تقطیع، شماره صفحه‌ها را خودتان به‌صورت پیام متنی می‌فرستید؛ برای نمونه: 1-5 یا 1-3,7,9-11.\n⏳ پیش از پردازش فایل، زمان انتظار تقریبی اعلام می‌شود.';
  if(mid)await edit(env,cid,mid,text,b);else await inline(env,cid,text,b)
}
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
    env.DB.prepare('DELETE FROM bot_settings WHERE key=?').bind(jobKey(id)),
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
    const scopedRows=await env.DB.prepare('SELECT id,chapter,section,difficulty,question,option1,option2,option3,option4 FROM quiz_questions WHERE grade=? AND subject=?').bind(p.grade,p.subject).all();
    let scoped=scopedRows.results||[];
    if(Array.isArray(p.range_pairs)&&p.range_pairs.length){const pairSet=new Set(p.range_pairs.map(x=>examKey(x.chapter)+'\u0001'+examKey(x.section)));scoped=scoped.filter(x=>pairSet.has(examKey(x.chapter)+'\u0001'+examKey(x.section)));}
    else if(Array.isArray(p.chapter_range)&&p.chapter_range.length){const chapterSet=new Set(p.chapter_range.map(examKey));scoped=scoped.filter(x=>chapterSet.has(examKey(x.chapter)));}
    const perLevel={};for(const level of ['آسان','متوسط','سخت'])perLevel[level]=uniqueQuestions(scoped.filter(x=>x.difficulty===level)).length;
    const allCount=uniqueQuestions(scoped).length;
    const levels=[{value:'',label:`همه سطح‌ها · ${allCount} سؤال`},...['آسان','متوسط','سخت'].filter(level=>perLevel[level]>0).map(level=>({value:level,label:`${level} · ${perLevel[level]} سؤال`}))];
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
if(data.startsWith('t:')){
  if(!(await active(env,cid)))return requireSub(env,cid,mid);
  let a=data.slice(2),st=await getState(env,cid);
  if(st.action==='processing'&&!(await getJob(env,cid))){await clearState(env,cid);st={action:null,payload:{}}}
  if(st.action==='processing')return edit(env,cid,mid,'⏳ درخواست قبلی شما هنوز در حال پردازش است. لطفاً تا دریافت نتیجه صبر کنید.',[[btn('🏠 منوی اصلی','m:home')]]);
  if(a==='done'){
    if(!['merge','img2pdf'].includes(st.action)||!st.payload.files?.length)return edit(env,cid,mid,'هنوز فایلی دریافت نشده است.',[[btn('↩️ بازگشت به ابزارها','t:back')],[btn('🏠 منوی اصلی','m:home')]]);
    return runProcessor(env,cid,st.action,st.payload)
  }
  if(a==='back'){await clearState(env,cid);return showTools(env,cid,mid)}
  if(['merge','img2pdf'].includes(a)){
    await state(env,cid,a,{files:[]});
    const label=a==='merge'?'PDF':'تصویر JPG یا PNG';
    const title=a==='merge'?'🧩 ادغام PDF':'🖼 تبدیل عکس به PDF';
    return edit(env,cid,mid,`${title}\n\nفایل‌های ${label} را ارسال کنید. می‌توانید چند فایل بفرستید؛ پس از ارسال همه فایل‌ها، «اتمام و پردازش» را بزنید.\n\nبرای لغو، دکمه لغو را انتخاب کنید.`,[[btn('✅ اتمام و پردازش','t:done')],[btn('↩️ بازگشت به ابزارها','t:back')],[btn('❌ لغو','m:home')]]);
  }
  if(a==='split'){
    await state(env,cid,'split_range_wait');
    return edit(env,cid,mid,'✂️ تقطیع PDF\n\nابتدا شماره صفحه‌های موردنظر را به‌صورت پیام متنی ارسال کنید.\n\nنمونه‌ها:\n• 1-5\n• 1-3,7,9-11\n\nپس از دریافت محدوده، فایل PDF را ارسال می‌کنید. انتخاب صفحات فقط با پیام متنی انجام می‌شود.',[[btn('↩️ بازگشت به ابزارها','t:back')],[btn('❌ لغو','m:home')]]);
  }
  if(a==='pdf2img'){
    await state(env,cid,'pdf2img_wait');
    return edit(env,cid,mid,`📄 تبدیل PDF به عکس\n\nفایل PDF را ارسال کنید. سقف مجاز: ${env.MAX_PDF_PAGES||300} صفحه.\n\nپیش از پردازش، زمان انتظار تقریبی اعلام می‌شود.`,[[btn('↩️ بازگشت به ابزارها','t:back')],[btn('❌ لغو','m:home')]]);
  }
  if(a==='translate'){
    await state(env,cid,'translate_wait');
    return edit(env,cid,mid,'🌐 متن موردنظر برای ترجمه را ارسال کنید.',[[btn('↩️ بازگشت به ابزارها','t:back')],[btn('❌ لغو','m:home')]])
  }
}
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
  let lastError;
  for(let attempt=0;attempt<3;attempt++){
    try{
      const meta=await api(env,'getFile',{file_id:fileId});
      if(!meta?.ok)throw Error(meta?.description||'دریافت مشخصات فایل از سروش ناموفق بود');
      const info=meta.result||{};
      const fileSize=Number(info.file_size||info.fileSize||info.size||0);
      if(fileSize>maxBytes)throw Error('حجم فایل از سقف مجاز بیشتر است.');
      const path=info.file_path||info.filePath||info.path||info.file_url||info.fileUrl;
      if(!path)throw Error('API سروش مسیر دانلود فایل را برنگرداند.');
      const url=String(path).startsWith('http')?String(path):`https://api.splus.ir/file/bot${env.BOT_TOKEN}/${String(path).replace(/^\//,'')}`;
      const r=await fetch(url,{signal:AbortSignal.timeout(45000)});
      if(!r.ok)throw Error(`دانلود فایل از سروش ناموفق بود (${r.status})`);
      const declared=Number(r.headers.get('content-length')||0);
      if(declared>maxBytes)throw Error('حجم فایل از سقف مجاز بیشتر است.');
      const bytes=new Uint8Array(await r.arrayBuffer());
      if(bytes.byteLength>maxBytes)throw Error('حجم فایل از سقف مجاز بیشتر است.');
      if(!bytes.byteLength)throw Error('فایل دریافت‌شده خالی است.');
      return bytes;
    }catch(e){
      lastError=e;
      if(String(e?.message).includes('سقف مجاز'))break;
      if(attempt<2)await sleep(500*(attempt+1));
    }
  }
  throw lastError||Error('دریافت فایل از سروش ناموفق بود.');
}
async function sendBinaryDocument(env,cid,bytes,filename,caption='فایل آماده شد.'){
  const form=new FormData();form.set('chat_id',String(cid));form.set('caption',caption);
  form.set('document',new Blob([bytes],{type:'application/octet-stream'}),filename);
  const r=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/sendDocument`,{method:'POST',body:form,signal:AbortSignal.timeout(120000)});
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
function parsePdfPageSelection(input){
  const normalized=String(input||'')
    .replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[،؛;]/g,',')
    .replace(/[–—]/g,'-')
    .replace(/\s+/g,'');
  if(!normalized||!/^[0-9,-]+$/.test(normalized))return null;
  const pages=[];
  for(const part of normalized.split(',')){
    if(!part)return null;
    const m=part.match(/^(\d+)(?:-(\d+))?$/);
    if(!m)return null;
    const start=Number(m[1]),end=Number(m[2]||m[1]);
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<1||end<start||end-start>300)return null;
    for(let n=start;n<=end;n++)if(!pages.includes(n))pages.push(n);
    if(pages.length>300)return null;
  }
  return pages.length?pages:null;
}
// ---------- صف کارهای فایل ----------
// کار پس‌زمینه‌ی وب‌هوک (waitUntil) حداکثر ۳۰ ثانیه بعد از پاسخ توسط Cloudflare بی‌صدا قطع می‌شود.
// بنابراین هر درخواست ابتدا در D1 ثبت می‌شود: فایل‌های کوچک فوراً پردازش می‌شوند و بقیه (یا کارهای قطع‌شده)
// را cron هر دقیقه برمی‌دارد. در هر صورت کاربر در نهایت نتیجه یا پیام خطا دریافت می‌کند.
const JOB_PREFIX='pdfjob:';
const JOB_MAX_TRIES=2;
const INLINE_MAX_BYTES=4*1024*1024;
const jobKey=cid=>JOB_PREFIX+String(cid);
async function getJob(env,cid){return env.DB.prepare('SELECT value FROM bot_settings WHERE key=?').bind(jobKey(cid)).first()}
// پیام نتیجه حتماً باید برسد: اگر ویرایش پیام قبلی ممکن نبود، پیام جدید فرستاده می‌شود
async function notify(env,cid,progressId,text){
  if(progressId){const r=await api(env,'editMessageText',{chat_id:cid,message_id:progressId,text});if(r?.ok)return}
  await send(env,cid,text);
}
async function finishJob(env,cid,id){
  await env.DB.prepare("DELETE FROM bot_settings WHERE key=? AND json_extract(value,'$.id')=?").bind(jobKey(cid),id).run();
  // فقط حالت «در حال پردازش» پاک می‌شود تا ابزار جدیدی که کاربر باز کرده خراب نشود
  await env.DB.prepare("DELETE FROM user_state WHERE chat_id=? AND action='processing'").bind(String(cid)).run();
}
async function runProcessor(env,cid,action,payload){
  if(!(await active(env,cid)))return requireSub(env,cid);
  if(await getJob(env,cid))return send(env,cid,'⏳ درخواست قبلی شما هنوز در حال پردازش است. لطفاً تا دریافت نتیجه صبر کنید.');
  // Give the user an honest, operation-specific waiting estimate before expensive work starts.
  const mb=Math.max(0,Number(payload.file_size||payload.total_size||0))/(1024*1024);
  let estimate;
  if(action==='pdf2img') estimate=mb>20?'حدود ۱ تا ۳ دقیقه':'حدود ۳۰ تا ۹۰ ثانیه';
  else if(action==='merge') estimate=mb>20?'حدود ۳۰ تا ۹۰ ثانیه':'حدود ۱۵ تا ۴۵ ثانیه';
  else if(action==='split') estimate=mb>20?'حدود ۲۰ تا ۶۰ ثانیه':'حدود ۱۰ تا ۳۰ ثانیه';
  else estimate=mb>20?'حدود ۲۰ تا ۶۰ ثانیه':'حدود ۱۰ تا ۳۰ ثانیه';
  const size=Math.max(0,Number(payload.file_size||payload.total_size||0));
  const inlineNow=action!=='pdf2img'&&size<=INLINE_MAX_BYTES;
  const job={id:crypto.randomUUID(),cid:String(cid),action,payload,progressId:null,tries:0,leaseUntil:Date.now()+60000};
  const inserted=await env.DB.prepare('INSERT OR IGNORE INTO bot_settings(key,value) VALUES(?,?)').bind(jobKey(cid),JSON.stringify(job)).run();
  if(!(inserted.meta?.changes>0))return;
  await state(env,cid,'processing',{});
  const started=await send(env,cid,`⏳ فایل دریافت شد؛ ${inlineNow?'پردازش آغاز شد.':'در صف پردازش قرار گرفت (شروع تا حدود ۱ دقیقه).'}\n\n🕒 زمان انتظار تقریبی: ${estimate}\nاین زمان با توجه به حجم فایل، تعداد صفحات و سرعت سرویس ممکن است تغییر کند.\n\nلطفاً درخواست را دوباره ارسال نکنید؛ نتیجه همین‌جا اعلام می‌شود.`);
  job.progressId=started?.result?.message_id||null;
  if(inlineNow){job.tries=1;job.leaseUntil=Date.now()+90000}else job.leaseUntil=0;
  await env.DB.prepare("UPDATE bot_settings SET value=? WHERE key=? AND json_extract(value,'$.id')=?").bind(JSON.stringify(job),jobKey(cid),job.id).run();
  if(inlineNow)await executeJob(env,job);
}
async function loadPdf(bytes){
  try{return await PDFDocument.load(bytes,{updateMetadata:false,parseSpeed:Infinity})}
  catch(e){
    if(/encrypt/i.test(String(e?.message||e)))throw Error('این PDF رمزگذاری یا محدود شده است. ابتدا رمز/محدودیت آن را بردارید و دوباره ارسال کنید.');
    throw Error('فایل PDF خراب یا نامعتبر است و خوانده نشد.');
  }
}
async function executeJob(env,job){
  const {cid,action,progressId}=job,payload=job.payload||{};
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
      for(const f of payload.files||[]){const bytes=await load(f);const doc=await loadPdf(bytes);count+=doc.getPageCount();if(count>Number(env.MAX_PDF_PAGES||300))throw Error('تعداد صفحات مجموع فایل‌ها از سقف مجاز بیشتر است.');const pages=await out.copyPages(doc,doc.getPageIndices());for(const page of pages)out.addPage(page)}
      output=await out.save();filename='hamyar-merged.pdf';
    }else if(action==='split'){
      const bytes=await load({file_id:payload.file_id});const src=await loadPdf(bytes);const total=src.getPageCount();
      const selected=Array.isArray(payload.pages)?payload.pages.map(Number):[];
      if(!selected.length||selected.some(n=>!Number.isInteger(n)||n<1||n>total))throw Error(`شماره صفحات نامعتبر است؛ این فایل ${total} صفحه دارد. لطفاً صفحات را دوباره به‌صورت متن ارسال کنید.`);
      if(selected.length>Number(env.MAX_PDF_PAGES||300))throw Error('تعداد صفحات انتخاب‌شده از سقف مجاز بیشتر است.');
      const out=await PDFDocument.create();const pages=await out.copyPages(src,selected.map(n=>n-1));for(const page of pages)out.addPage(page);output=await out.save();filename=`hamyar-pages-${selected.length}-selected.pdf`;
    }else if(action==='img2pdf'){
      const out=await PDFDocument.create();let count=0;
      for(const f of payload.files||[]){const bytes=await load(f);let img;try{img=await out.embedJpg(bytes)}catch{try{img=await out.embedPng(bytes)}catch{throw Error('فرمت تصویر پشتیبانی نمی‌شود؛ عکس را با فرمت JPG یا PNG ارسال کنید.')}}
        const page=out.addPage([img.width,img.height]);page.drawImage(img,{x:0,y:0,width:img.width,height:img.height});count++;if(count>Number(env.MAX_PDF_PAGES||300))throw Error('تعداد تصاویر بیش از سقف مجاز است.')}
      if(!count)throw Error('هیچ تصویری دریافت نشد.');output=await out.save();filename='hamyar-images.pdf';
    }else if(action==='pdf2img'){
      if(!env.CONVERTAPI_SECRET)throw Error('برای تبدیل PDF به عکس، کلید ConvertAPI لازم است. مدیر باید CONVERTAPI_SECRET را ثبت کند.');
      const bytes=await load({file_id:payload.file_id});const form=new FormData();form.set('File',new Blob([bytes],{type:'application/pdf'}),'input.pdf');
      const r=await fetch('https://v2.convertapi.com/convert/pdf/to/jpg?Secret='+encodeURIComponent(env.CONVERTAPI_SECRET),{method:'POST',headers:{accept:'application/json'},body:form,signal:AbortSignal.timeout(120000)});
      const j=await r.json().catch(()=>null);
      if(!r.ok||!j?.Files?.length)throw Error(j?.Message||`تبدیل PDF به تصویر ناموفق بود (${r.status})`);
      if(j.Files.length>Number(env.MAX_PDF_PAGES||300))throw Error('تعداد صفحات فایل از سقف مجاز بیشتر است.');
      const zip=new JSZip();
      for(let i=0;i<j.Files.length;i++){
        const f=j.Files[i],name=f.FileName||`page-${i+1}.jpg`;
        // ConvertAPI به‌طور پیش‌فرض محتوای فایل را base64 در FileData می‌فرستد و Url ندارد
        if(f.FileData){zip.file(name,f.FileData,{base64:true});continue}
        if(!f.Url)throw Error('سرویس تبدیل، تصویری برنگرداند.');
        const fr=await fetch(f.Url,{signal:AbortSignal.timeout(30000)});
        if(!fr.ok)throw Error('دریافت تصویر تبدیل‌شده ناموفق بود');
        zip.file(name,await fr.arrayBuffer());
      }
      output=await zip.generateAsync({type:'uint8array',compression:'STORE'});filename='hamyar-pdf-images.zip';caption='🖼 تصاویر صفحات PDF در فایل ZIP';
    }else throw Error('عملیات ناشناخته است.');
    await sendBinaryDocument(env,cid,output,filename,caption);
    await finishJob(env,cid,job.id);
    await notify(env,cid,progressId,'✅ پردازش با موفقیت انجام شد و فایل خروجی ارسال شد.');
    await log(env,cid,'file_processed',action);
  }catch(e){
    await log(env,cid,'processor_error',String(e?.stack||e),'error');
    await finishJob(env,cid,job.id);
    await notify(env,cid,progressId,'⚠️ پردازش فایل انجام نشد: '+String(e?.message||e).slice(0,220)+'\n\nبرای تلاش دوباره، از منوی ابزارها شروع کنید.');
  }
}
// اجرا از cron: کارهای در صف، و کارهایی که Worker وسط آن‌ها قطع شده (timeout / CPU / حافظه)
async function runJobs(env){
  const startedAt=Date.now();
  const rows=await env.DB.prepare('SELECT key,value FROM bot_settings WHERE key LIKE ? LIMIT 20').bind(JOB_PREFIX+'%').all();
  let done=0;
  for(const row of rows.results||[]){
    if(done>=3||Date.now()-startedAt>30000)break;
    let job;try{job=JSON.parse(row.value)}catch{await env.DB.prepare('DELETE FROM bot_settings WHERE key=?').bind(row.key).run();continue}
    if(job.leaseUntil>Date.now())continue;
    if(job.tries>=JOB_MAX_TRIES){
      const gone=await env.DB.prepare('DELETE FROM bot_settings WHERE key=? AND value=?').bind(row.key,row.value).run();
      if(!(gone.meta?.changes>0))continue;
      await finishJob(env,job.cid,job.id);
      await log(env,job.cid,'processor_error',`job ${job.action} killed ${job.tries} times (CPU/memory/time limit)`,'error');
      await notify(env,job.cid,job.progressId,'⚠️ پردازش این فایل کامل نشد (فایل برای سرور سنگین است).\n\nلطفاً فایل کوچک‌تر یا با صفحات کمتر ارسال کنید.');
      continue;
    }
    job.tries++;job.leaseUntil=Date.now()+(job.action==='pdf2img'?5:3)*60000;
    // برداشتن اتمی کار تا دو اجرای cron هم‌زمان آن را پردازش نکنند
    const claim=await env.DB.prepare('UPDATE bot_settings SET value=? WHERE key=? AND value=?').bind(JSON.stringify(job),row.key,row.value).run();
    if(!(claim.meta?.changes>0))continue;
    done++;
    await executeJob(env,job);
  }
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
  p.files=p.files||[];p.files.push({file_id:file,type:isPhoto?'photo':'document',file_size:fileSize});p.total_size=(Number(p.total_size)||0)+fileSize;await state(env,cid,st.action,p);
  return send(env,cid,`📥 فایل ${p.files.length} دریافت شد.\nبرای افزودن فایل بعدی، آن را ارسال کنید. وقتی تمام شد، دکمه «اتمام و پردازش» را در پیام ابزار بزنید.`);
}
if(st.action==='split_range_wait'&&txt){
   const pages=parsePdfPageSelection(txt);
   if(!pages)return send(env,cid,'⚠️ قالب صفحات معتبر نیست. نمونه‌های صحیح: 1-5 یا 1-3,7,9-11. لطفاً شماره صفحات را فقط به‌صورت متن بفرستید.');
   await state(env,cid,'split_file_wait',{pages});
   return send(env,cid,`✅ محدوده صفحات ثبت شد: ${pages.join('، ')}\n\nحالا فایل PDF را ارسال کنید. پس از دریافت فایل، تقطیع آغاز می‌شود.`);
 }
 if(st.action==='split_file_wait'&&m.document){
   if((m.document.mime_type||'').toLowerCase()!=='application/pdf'&&!/\.pdf$/i.test(m.document.file_name||''))return send(env,cid,'