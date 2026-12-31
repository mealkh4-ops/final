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
async function telegramRequest(env,method,body={},multipart=false){
  if(!env.TELEGRAM_BOT_TOKEN)return {ok:false,description:'TELEGRAM_BOT_TOKEN تنظیم نشده است.'};
  try{
    const options=multipart?{method:'POST',body,signal:AbortSignal.timeout(45000)}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)};
    const r=await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,options);
    const j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر Telegram API'}));
    if(!r.ok||!j.ok)log(env,body?.chat_id||null,'telegram_api_error',method+': '+(j.description||r.status),'error');
    return j;
  }catch(e){log(env,body?.chat_id||null,'telegram_api_error',method+': '+String(e).slice(0,180),'error');return {ok:false,description:String(e)}}
}
async function api(env,method,params={}){
  env.__calls=(env.__calls||0)+1;
  const rawChat=String(params.chat_id??'');
  if(rawChat.startsWith('telegram:')){
    const chat_id=rawChat.slice(9);
    const body={...params,chat_id};
    if(method==='sendMessage'){
      if(body.reply_markup?.keyboard){
        body.reply_markup={keyboard:body.reply_markup.keyboard,resize_keyboard:true,is_persistent:true};
      }
      return telegramRequest(env,'sendMessage',body);
    }
    if(method==='editMessageText'){
      if(!body.reply_markup?.inline_keyboard)delete body.reply_markup;
      return telegramRequest(env,'editMessageText',body);
    }
    if(method==='answerCallbackQuery')return telegramRequest(env,'answerCallbackQuery',{callback_query_id:params.callback_query_id,...(params.text?{text:params.text}:{}),...(params.show_alert!==undefined?{show_alert:params.show_alert}:{})});
    if(method==='deleteMessage')return telegramRequest(env,'deleteMessage',body);
    if(method==='sendDocument'||method==='sendPhoto'){
      const rawFile=String(params.document||params.photo||'');
      const file_id=rawFile.startsWith('telegram:')?rawFile.slice(9):rawFile;
      return telegramRequest(env,method,{chat_id,[method==='sendDocument'?'document':'photo']:file_id,caption:String(params.caption||'')});
    }
    if(method==='getFile')return telegramRequest(env,'getFile',{file_id:params.file_id});
    return {ok:false,description:`روش ${method} برای تلگرام در این نسخه پشتیبانی نمی‌شود.`};
  }
  if(!env.BOT_TOKEN)throw Error('BOT_TOKEN تنظیم نشده است');
  let r,j;try{r=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(params),signal:AbortSignal.timeout(20000)});j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر API'}))}catch(e){j={ok:false,description:'خطای شبکه: '+String(e)};log(env,params.chat_id||null,'api_error',method+': '+j.description,'error');return j}if(!r.ok||!j.ok)log(env,params.chat_id||null,'api_error',method+': '+(j.description||r.status),'error');return j
}
const homeKb={keyboard:[[{text:'🏠 منوی اصلی'}]],resize_keyboard:true};
async function send(env,cid,text,keyboard=true){return api(env,'sendMessage',{chat_id:cid,text:String(text),...(keyboard?{reply_markup:homeKb}:{})})}
async function inline(env,cid,text,buttons){return api(env,'sendMessage',{chat_id:cid,text,reply_markup:{inline_keyboard:buttons}})}
async function deleteChatMessage(env,cid,mid){if(!mid)return;try{await api(env,'deleteMessage',{chat_id:cid,message_id:mid})}catch(e){log(env,cid,'exam_message_delete_error',String(e).slice(0,180),'warning')}}
async function edit(env,cid,mid,text,buttons){return api(env,'editMessageText',{chat_id:cid,message_id:mid,text,reply_markup:{inline_keyboard:buttons}})}
const btn=(text,callback_data)=>({text,callback_data});
async function state(env,cid,action,payload={}){await env.DB.prepare('INSERT INTO user_state(chat_id,action,payload,updated_at) VALUES(?,?,?,?) ON CONFLICT(chat_id) DO UPDATE SET action=excluded.action,payload=excluded.payload,updated_at=excluded.updated_at').bind(String(cid),action,JSON.stringify(payload),now()).run()}
async function getState(env,cid){let r=await env.DB.prepare('SELECT action,payload FROM user_state WHERE chat_id=?').bind(String(cid)).first();try{return r?{action:r.action,payload:JSON.parse(r.payload||'{}')}:{action:null,payload:{}}}catch{return {action:r?.action,payload:{}}}}
async function clearState(env,cid){await env.DB.prepare('DELETE FROM user_state WHERE chat_id=?').bind(String(cid)).run()}
async function user(env,cid){return env.DB.prepare('SELECT * FROM users WHERE chat_id=?').bind(String(cid)).first()}
async function linkedChat(env,cid){const r=await env.DB.prepare('SELECT CASE WHEN chat_id=? THEN linked_chat_id ELSE chat_id END AS other_chat FROM account_links WHERE chat_id=? OR linked_chat_id=? LIMIT 1').bind(String(cid),String(cid),String(cid)).first();return r?.other_chat||null}
async function isAccountLinked(env,cid){return !!(await linkedChat(env,cid))}
async function activeForChat(env,cid){const u=await user(env,cid);if(!u)return false;const valid=r=>!!(r&&r.is_active&&r.expires_at&&Date.parse(r.expires_at)>Date.now());if(u.user_type==='student'){const rows=await env.DB.prepare('SELECT expires_at,is_active FROM grade_subscriptions WHERE chat_id=?').bind(String(cid)).all();if((rows.results||[]).some(valid))return true;const legacy=await env.DB.prepare('SELECT expires_at,is_active FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();return valid(legacy)}const r=await env.DB.prepare('SELECT expires_at,is_active FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();return valid(r)}
async function active(env,cid){if(await activeForChat(env,cid))return true;const other=await linkedChat(env,cid);return other?activeForChat(env,other):false}
async function gradeActiveForChat(env,cid,grade){const u=await user(env,cid);if(!u)return false;if(u.user_type==='teacher')return true;if(u.user_type!=='student')return false;if(String(u.grade||'')===String(grade||'')){const own=await env.DB.prepare('SELECT expires_at,is_active FROM grade_subscriptions WHERE chat_id=? AND grade=?').bind(String(cid),String(grade||'')).first();if(own&&own.is_active&&own.expires_at&&Date.parse(own.expires_at)>Date.now())return true;const legacy=await env.DB.prepare('SELECT expires_at,is_active FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();return !!(legacy&&legacy.is_active&&legacy.expires_at&&Date.parse(legacy.expires_at)>Date.now())}const r=await env.DB.prepare('SELECT expires_at,is_active FROM grade_subscriptions WHERE chat_id=? AND grade=?').bind(String(cid),String(grade)).first();return !!(r&&r.is_active&&r.expires_at&&Date.parse(r.expires_at)>Date.now())}
async function gradeActive(env,cid,grade){if(await gradeActiveForChat(env,cid,grade))return true;const other=await linkedChat(env,cid);return other?gradeActiveForChat(env,other,grade):false}
async function activateGrade(env,cid,grade,days){const old=await env.DB.prepare('SELECT expires_at FROM grade_subscriptions WHERE chat_id=? AND grade=? AND is_active=1').bind(String(cid),String(grade)).first();let base=old?.expires_at&&Date.parse(old.expires_at)>Date.now()?Date.parse(old.expires_at):Date.now();const exp=new Date(base+days*86400000).toISOString();await env.DB.prepare('INSERT INTO grade_subscriptions(chat_id,grade,expires_at,is_active,created_at,updated_at) VALUES(?,?,?,1,?,?) ON CONFLICT(chat_id,grade) DO UPDATE SET expires_at=excluded.expires_at,is_active=1,updated_at=excluded.updated_at').bind(String(cid),String(grade),exp,now(),now()).run();return exp}
async function purchasedForChat(env,cid){let [p,s]=await Promise.all([env.DB.prepare("SELECT id FROM payments WHERE chat_id=? AND status='approved' LIMIT 1").bind(String(cid)).first(),env.DB.prepare('SELECT expires_at FROM subscriptions WHERE chat_id=?').bind(String(cid)).first()]);return !!(p||s?.expires_at)}
async function purchased(env,cid){if(await purchasedForChat(env,cid))return true;const other=await linkedChat(env,cid);return other?purchasedForChat(env,other):false}
async function hashLinkCode(code){const bytes=new TextEncoder().encode(String(code));const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('')}
async function createSubscriptionMigration(env,cid,target){
  if(!['telegram','soroush'].includes(target))return {ok:false,message:'پیام‌رسان مقصد معتبر نیست.'};
  if(!await activeForChat(env,cid))return {ok:false,message:'برای مهاجرت، باید اشتراک فعال داشته باشید.'};
  const sourcePlatform=String(cid).startsWith('telegram:')?'telegram':'soroush';
  if(sourcePlatform===target)return {ok:false,message:'پیام‌رسان مقصد باید با پیام‌رسان فعلی متفاوت باشد.'};
  const cooldown=await env.DB.prepare('SELECT last_migrated_at FROM migration_cooldowns WHERE chat_id=?').bind(String(cid)).first();
  if(cooldown?.last_migrated_at&&Date.now()-Date.parse(cooldown.last_migrated_at)<7*86400000){
    const next=new Date(Date.parse(cooldown.last_migrated_at)+7*86400000);
    return {ok:false,message:'برای مهاجرت دوباره باید ۷ روز از مهاجرت قبلی بگذرد. زمان مجاز بعدی: '+faDateTime(next)};
  }
  const raw=crypto.randomUUID().replace(/-/g,'').slice(0,24).toUpperCase();
  const digest=await hashLinkCode(raw),expires=new Date(Date.now()+15*60*1000).toISOString();
  await env.DB.prepare('INSERT INTO subscription_migration_tokens(token_hash,source_chat,target_platform,expires_at,created_at) VALUES(?,?,?,?,?)').bind(digest,String(cid),target,expires,now()).run();
  const link=target==='telegram'?`https://t.me/hamyar_bbot?start=mig_${raw}`:`https://splus.ir/hamyarr_bot?start=mig_${raw}`;
  return {ok:true,link,expires,target};
}
async function beginSubscriptionMigration(env,targetCid,raw){
  const digest=await hashLinkCode(String(raw||'').trim().toUpperCase());
  const token=await env.DB.prepare('SELECT source_chat,target_platform,expires_at,used_at FROM subscription_migration_tokens WHERE token_hash=?').bind(digest).first();
  if(!token||token.used_at||Date.parse(token.expires_at)<=Date.now())return send(env,targetCid,'❌ لینک مهاجرت نامعتبر یا منقضی شده است. از حساب مبدأ لینک تازه دریافت کنید.');
  const platform=String(targetCid).startsWith('telegram:')?'telegram':'soroush';
  if(token.target_platform!==platform)return send(env,targetCid,'❌ این لینک برای پیام‌رسان دیگری صادر شده است.');
  if(String(token.source_chat)===String(targetCid))return send(env,targetCid,'❌ حساب مبدأ و مقصد نمی‌توانند یکسان باشند.');
  const sourceCooldown=await env.DB.prepare('SELECT last_migrated_at FROM migration_cooldowns WHERE chat_id=?').bind(String(token.source_chat)).first();
  const targetCooldown=await env.DB.prepare('SELECT last_migrated_at FROM migration_cooldowns WHERE chat_id=?').bind(String(targetCid)).first();
  for(const c of [sourceCooldown,targetCooldown])if(c?.last_migrated_at&&Date.now()-Date.parse(c.last_migrated_at)<7*86400000)return send(env,targetCid,'❌ یکی از این حساب‌ها در ۷ روز گذشته مهاجرت داشته است؛ فعلاً امکان مهاجرت وجود ندارد.');
  if(!await activeForChat(env,token.source_chat))return send(env,targetCid,'❌ اشتراک حساب مبدأ دیگر فعال نیست. مهاجرت انجام نمی‌شود.');
  const src=await user(env,token.source_chat);
  if(!src||!authenticated(src))return send(env,targetCid,'❌ حساب مبدأ معتبر نیست.');
  await state(env,targetCid,'subscription_migration_confirm',{token:raw.toUpperCase(),source_chat:String(token.source_chat),target_platform:platform});
  return inline(env,targetCid,'⚠️ هشدار مهم: مهاجرت اشتراک\n\nبا تأیید شما:\n• اشتراک فعال حساب مبدأ غیرفعال می‌شود.\n• اشتراک فعلی حساب مقصد غیرفعال و با اشتراک مبدأ جایگزین می‌شود.\n• اطلاعات هویتی، سوابق، پرداخت‌ها و تاریخچه هیچ‌کدام از حساب‌ها جابه‌جا یا حذف نمی‌شوند.\n• پس از مهاجرت، دسترسی اشتراک از حساب مقصد خواهد بود و حساب مبدأ اشتراک فعال نخواهد داشت.\n• مهاجرت بعدی فقط پس از گذشت ۷ روز امکان‌پذیر است.\n\nاگر لینک را خودتان درخواست نکرده‌اید، لغو را بزنید.',[[btn('⚠️ تأیید و انتقال اشتراک','mig:confirm:'+raw.toUpperCase())],[btn('لغو عملیات','mig:cancel')]]);
}
async function completeSubscriptionMigration(env,targetCid,raw){
  const digest=await hashLinkCode(String(raw||'').trim().toUpperCase());
  const token=await env.DB.prepare('SELECT source_chat,target_platform,expires_at,used_at FROM subscription_migration_tokens WHERE token_hash=?').bind(digest).first();
  if(!token||token.used_at||Date.parse(token.expires_at)<=Date.now())return send(env,targetCid,'❌ لینک مهاجرت منقضی یا قبلاً استفاده شده است.');
  const platform=String(targetCid).startsWith('telegram:')?'telegram':'soroush';
  if(token.target_platform!==platform)return send(env,targetCid,'❌ مقصد این لینک با پیام‌رسان فعلی یکسان نیست.');
  const source=String(token.source_chat),target=String(targetCid),t=now();
  if(source===target)return send(env,targetCid,'❌ حساب مبدأ و مقصد یکسان هستند.');
  if(!await activeForChat(env,source))return send(env,targetCid,'❌ اشتراک حساب مبدأ دیگر فعال نیست.');
  const [srcSub,srcGrades,dstSub,dstGrades,srcCool,dstCool]=await Promise.all([
    env.DB.prepare('SELECT expires_at,is_active,reminded_3d,updated_at FROM subscriptions WHERE chat_id=?').bind(source).first(),
    env.DB.prepare('SELECT grade,expires_at,is_active,created_at,updated_at FROM grade_subscriptions WHERE chat_id=?').bind(source).all(),
    env.DB.prepare('SELECT expires_at,is_active,reminded_3d,updated_at FROM subscriptions WHERE chat_id=?').bind(target).first(),
    env.DB.prepare('SELECT grade,expires_at,is_active,created_at,updated_at FROM grade_subscriptions WHERE chat_id=?').bind(target).all(),
    env.DB.prepare('SELECT last_migrated_at FROM migration_cooldowns WHERE chat_id=?').bind(source).first(),
    env.DB.prepare('SELECT last_migrated_at FROM migration_cooldowns WHERE chat_id=?').bind(target).first()
  ]);
  for(const c of [srcCool,dstCool])if(c?.last_migrated_at&&Date.now()-Date.parse(c.last_migrated_at)<7*86400000)return send(env,targetCid,'❌ محدودیت هفت‌روزه مهاجرت برای یکی از حساب‌ها فعال است.');
  const src=await user(env,source);if(!src||!authenticated(src))return send(env,targetCid,'❌ حساب مبدأ معتبر نیست.');
  const grades=srcGrades.results||[],oldGrades=dstGrades.results||[];
  const history={source_subscription:srcSub||null,source_grade_subscriptions:grades,destination_subscription:dstSub||null,destination_grade_subscriptions:oldGrades};
  const statements=[
    env.DB.prepare('UPDATE subscription_migration_tokens SET used_at=?,target_chat=? WHERE token_hash=? AND used_at IS NULL AND expires_at>?').bind(t,target,digest,t),
    env.DB.prepare('INSERT INTO subscription_migration_history(source_chat,target_chat,source_platform,target_platform,migrated_at,subscription_snapshot_json) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM subscription_migration_tokens WHERE token_hash=? AND used_at=? AND target_chat=?)').bind(source,target,source.startsWith('telegram:')?'telegram':'soroush',platform,t,JSON.stringify(history),digest,t,target),
    env.DB.prepare('UPDATE subscriptions SET is_active=0,updated_at=? WHERE chat_id IN (?,?) AND EXISTS(SELECT 1 FROM subscription_migration_tokens WHERE token_hash=? AND used_at=? AND target_chat=?)').bind(t,source,target,digest,t,target),
    env.DB.prepare('UPDATE grade_subscriptions SET is_active=0,updated_at=? WHERE chat_id IN (?,?) AND EXISTS(SELECT 1 FROM subscription_migration_tokens WHERE token_hash=? AND used_at=? AND target_chat=?)').bind(t,source,target,digest,t,target)
  ];
  if(srcSub)statements.push(env.DB.prepare('INSERT INTO subscriptions(chat_id,expires_at,is_active,reminded_3d,updated_at) SELECT ?,?,?,0,? WHERE EXISTS(SELECT 1 FROM subscription_migration_tokens WHERE token_hash=? AND used_at=? AND target_chat=?) ON CONFLICT(chat_id) DO UPDATE SET expires_at=excluded.expires_at,is_active=excluded.is_active,reminded_3d=0,updated_at=excluded.updated_at').bind(target,srcSub.expires_at,srcSub.is_active,t,digest,t,target));
  for(const g of grades)statements.push(env.DB.prepare('INSERT INTO grade_subscriptions(chat_id,grade,expires_at,is_active,created_at,updated_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM subscription_migration_tokens WHERE token_hash=? AND used_at=? AND target_chat=?) ON CONFLICT(chat_id,grade) DO UPDATE SET expires_at=excluded.expires_at,is_active=excluded.is_active,created_at=excluded.created_at,updated_at=excluded.updated_at').bind(target,g.grade,g.expires_at,g.is_active,g.created_at||t,t,digest,t,target));
  statements.push(
    env.DB.prepare('INSERT INTO migration_cooldowns(chat_id,last_migrated_at) SELECT ?,? WHERE EXISTS(SELECT 1 FROM subscription_migration_tokens WHERE token_hash=? AND used_at=? AND target_chat=?) ON CONFLICT(chat_id) DO UPDATE SET last_migrated_at=excluded.last_migrated_at').bind(source,t,digest,t,target),
    env.DB.prepare('INSERT INTO migration_cooldowns(chat_id,last_migrated_at) SELECT ?,? WHERE EXISTS(SELECT 1 FROM subscription_migration_tokens WHERE token_hash=? AND used_at=? AND target_chat=?) ON CONFLICT(chat_id) DO UPDATE SET last_migrated_at=excluded.last_migrated_at').bind(target,t,digest,t,target)
  );
  try{const result=await env.DB.batch(statements);if(!(result?.[0]?.meta?.changes>0&&result?.[1]?.meta?.changes>0))return send(env,targetCid,'❌ این لینک قبلاً استفاده شده یا عملیات هم‌زمان دیگری انجام شده است.');}
  catch(e){await log(env,targetCid,'subscription_migration_error',String(e),'error');return send(env,targetCid,'❌ مهاجرت انجام نشد. هیچ تغییری در اشتراک‌ها ثبت نشده است. لطفاً با پشتیبانی تماس بگیرید.');}
  await clearState(env,targetCid);
  await log(env,source,'subscription_migrated_out',`target=${target}; platform=${platform}`);
  await log(env,target,'subscription_migrated_in',`source=${source}; platform=${platform}`);
  await send(env,source,'ℹ️ اشتراک شما به پیام‌رسان مقصد منتقل شد و در این حساب غیرفعال است. اطلاعات و سوابق حساب شما حفظ شده‌اند.');
  const dst=await user(env,target);if(!authenticated(dst)){await send(env,target,'✅ مهاجرت اشتراک انجام شد. اشتراک فعال شد؛ حالا اطلاعات نقش و پایه حساب مقصد را تکمیل کنید.');return start(env,target)}return menu(env,target);
}

function authenticated(u){return !!u&&Number(u.role_selected||0)===1&&['student','teacher'].includes(u.user_type)&&(u.user_type!=='student'||GRADES.includes(u.grade||''))}
async function start(env,cid,mid){let b=[[btn('🎓 دانش‌آموز متوسطه اول','reg:type:student')],[btn('👩‍🏫 معلم','reg:type:teacher')]];let t='سلام! به همیار خوش آمدید 🌟\n\nبرای شروع، نوع حساب خود را انتخاب کنید.\n\nدانش‌آموز: دسترسی به پایه انتخابی با اشتراک\nمعلم: دسترسی آموزشی به همه پایه‌ها';await send(env,cid,'برای بازگشت در هر مرحله، دکمه ثابت «🏠 منوی اصلی» را بزنید.');if(mid)await edit(env,cid,mid,t,b);else await inline(env,cid,t,b)}
async function ensureExamTrialTable(env){
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS exam_trial_usage(chat_id TEXT PRIMARY KEY, exam_count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)").run();
}
async function examTrialRemaining(env,cid){
  await ensureExamTrialTable(env);
  const row=await env.DB.prepare('SELECT exam_count FROM exam_trial_usage WHERE chat_id=?').bind(String(cid)).first();
  return Math.max(0,2-Number(row?.exam_count||0));
}
async function claimExamTrial(env,cid){
  await ensureExamTrialTable(env);
  const r=await env.DB.prepare("INSERT INTO exam_trial_usage(chat_id,exam_count,updated_at) VALUES(?,1,?) ON CONFLICT(chat_id) DO UPDATE SET exam_count=exam_count+1,updated_at=excluded.updated_at WHERE exam_count<2").bind(String(cid),now()).run();
  return Number(r.meta?.changes||0)>0;
}
async function releaseExamTrial(env,cid){
  await env.DB.prepare("UPDATE exam_trial_usage SET exam_count=MAX(0,exam_count-1),updated_at=? WHERE chat_id=?").bind(now(),String(cid)).run();
}
async function menu(env,cid,mid){let u=await user(env,cid);if(!authenticated(u))return start(env,cid,mid);const sub=await active(env,cid),rows=[];if(u.user_type==='student'){const trial=sub?2:await examTrialRemaining(env,cid);rows.push([btn((sub||trial>0?'':'🔒 ')+`🧪 ساخت آزمون شخصی${!sub?' · '+trial+' تست رایگان':''}`,'m:exam')],[btn((sub?'':'🔒 ')+'🌐 ترجمه متن','m:tools')],[btn('🌱 انگیزشی','m:motivation')],[btn('💰 درآمدزایی','m:invite')]);}else if(u.user_type==='teacher'){const trial=sub?2:await examTrialRemaining(env,cid);rows.push([btn((sub?'':'🔒 ')+'🖨 ساخت آزمون چاپی','m:exam:print')],[btn((sub||trial>0?'':'🔒 ')+`💻 ساخت آزمون HTML${!sub?' · '+trial+' تست رایگان':''}`,'m:exam:html')],[btn((sub?'':'🔒 ')+'🌐 ترجمه متن','m:tools')],[btn('🌱 انگیزشی','m:motivation')],[btn('💰 درآمدزایی','m:invite')]);}if(!sub)rows.push([btn('💳 خرید اشتراک','m:payment')]);rows.push([btn('👤 پروفایل','m:profile')]);let role=u.user_type==='student'?'دانش‌آموز متوسطه اول':'معلم';let t='🏠 منوی اصلی همیار\n\nنقش: '+role;if(u.user_type==='student')t+='\nپایه اصلی: '+(u.grade||'—');if(!sub)t+='\n\n🧪 آزمون آزمایشی باقی‌مانده: '+await examTrialRemaining(env,cid)+' از ۲';if(mid){let r=await edit(env,cid,mid,t,rows);if(!r.ok)await inline(env,cid,t,rows)}else await inline(env,cid,t,rows)}
async function requireSub(env,cid,mid){let b=[[btn('💳 خرید اشتراک','m:payment')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,'🔒 این قابلیت به اشتراک فعال نیاز دارد.',b);else await inline(env,cid,'🔒 این قابلیت به اشتراک فعال نیاز دارد.',b)}
async function paymentMenu(env,cid,mid){const u=await user(env,cid),days=Number(env.SUBSCRIPTION_DAYS||30);let text='💳 خرید اشتراک همیار\nمدت هر اشتراک: '+days+' روز\n\n',buttons=[];if(u?.user_type==='student'){text+='اشتراک پایه '+u.grade+': ۹۹٬۰۰۰ تومان\nبرای خرید پایه دیگر، از پروفایل اقدام کنید.';await state(env,cid,'purchase_select',{purchase_type:'grade',purchase_grade:u.grade});buttons.push([btn('خرید اشتراک پایه '+u.grade+' | ۹۹٬۰۰۰ تومان','p:buy')]);}else if(u?.user_type==='teacher'){text+='اشتراک معلم: ۳۶۹٬۰۰۰ تومان\nدسترسی به محتوای همه پایه‌ها.';await state(env,cid,'purchase_select',{purchase_type:'teacher',purchase_grade:''});buttons.push([btn('خرید اشتراک معلم','p:buy')]);}buttons.push([btn('🏠 منوی اصلی','m:home')]);if(mid)await edit(env,cid,mid,text,buttons);else await inline(env,cid,text,buttons)}
async function motivation(env,cid){const total=await env.DB.prepare('SELECT COUNT(*) AS n FROM motivations').first();const n=Number(total?.n||0);if(!n)return send(env,cid,'🌱 هر روز فرصتی تازه برای پیشرفت است.');const cursor=await env.DB.prepare('INSERT INTO motivation_cursor(id,position) VALUES(1,1) ON CONFLICT(id) DO UPDATE SET position=motivation_cursor.position+1 RETURNING position').first();const position=Math.max(0,Number(cursor?.position||1)-1)%n;const row=await env.DB.prepare('SELECT text FROM motivations ORDER BY display_order,id LIMIT 1 OFFSET ?').bind(position).first();return send(env,cid,row?.text?'🌱 '+row.text:'🌱 هر روز فرصتی تازه برای پیشرفت است.')}
async function showTools(env,cid,mid){
  const b=[[btn('🌐 ترجمه متن','t:translate')],[btn('🏠 منوی اصلی','m:home')]];
  const text='🌐 خدمات ترجمه همیار\n\nمتن موردنظر برای ترجمه را ارسال کنید.';
  if(mid)await edit(env,cid,mid,text,b);else await inline(env,cid,text,b)
}
async function sendContent(env,cid,rows){
  if(!rows.length)return send(env,cid,'برای این دسته هنوز فایلی ثبت نشده است.');
  let failed=0;
  for(const n of rows){
    let r;
    const fileId=String(n.file_id||''),targetTelegram=String(cid).startsWith('telegram:'),sourceTelegram=fileId.startsWith('telegram:');
    const caption=`📚 ${n.title}\n${n.subject||''}${n.chapter?' / '+n.chapter:''}`;
    if(targetTelegram!==sourceTelegram){
      const bytes=targetTelegram?await getSoroushFile(env,fileId):await getTelegramFile(env,fileId.slice(9));
      r=await sendBinaryDocument(env,cid,bytes,`${String(n.title||'lesson').replace(/[\\/:*?"<>|]/g,'_').slice(0,80)}.pdf`,caption);
    }else{
      r=await api(env,'sendDocument',{chat_id:cid,document:sourceTelegram?fileId.slice(9):fileId,caption});
    }
    if(!r?.ok)failed++;
  }
  if(failed)await send(env,cid,`⚠️ ارسال ${failed} فایل از ${rows.length} فایل ناموفق بود. لطفاً کمی بعد دوباره تلاش کنید.`);
}
async function contentMenu(env,cid,mid,kind){const u=await user(env,cid);if(!u||!['student','teacher'].includes(u.user_type))return send(env,cid,'این بخش مخصوص دانش‌آموز و معلم است.');if(u.user_type==='teacher'){if(!(await active(env,cid)))return requireSub(env,cid,mid);await state(env,cid,'teacher_content_grade',{kind});return edit(env,cid,mid,'پایه موردنظر برای مشاهده محتوا را انتخاب کنید:',GRADES.map(g=>[btn(g,'teacher:grade:'+g)]));}const available=[];for(const g of GRADES)if(await gradeActive(env,cid,g))available.push(g);if(!available.length)return requireSub(env,cid,mid);if(available.length>1){await state(env,cid,'student_content_grade',{kind,grades:available});return edit(env,cid,mid,'به کدام پایه دسترسی دارید؟ پایه را انتخاب کنید:',available.map(g=>[btn(g,'student:grade:'+g)]));}return showStudentSubjects(env,cid,mid,kind,available[0]);}
async function showStudentSubjects(env,cid,mid,kind,grade){const u=await user(env,cid);if(!await gradeActive(env,cid,grade))return requireSub(env,cid,mid);const rows=await env.DB.prepare('SELECT subject,MIN(subject_order) AS ord FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') GROUP BY subject ORDER BY ord,subject').bind(kind,grade,u.field||'').all();if(!rows.results.length)return send(env,cid,'هنوز محتوایی برای این پایه ثبت نشده است.');const buttons=rows.results.map((x,i)=>[btn(x.subject,`c:s:${kind}:${i}`)]);await state(env,cid,'nav_subject',{kind,grade,subjects:rows.results.map(x=>x.subject)});buttons.push([btn('🏠 منوی اصلی','m:home')]);return edit(env,cid,mid,`📚 درسنامه پایه ${grade} | درس موردنظر را انتخاب کنید:`,buttons)}
async function adminMenu(env,cid,mid){let b=[[btn('➕ افزودن درسنامه','a:add:note')],[btn('🗂 مدیریت و حذف محتوا','a:manage')],[btn('💳 بررسی پرداخت‌ها','a:payments')],[btn('📊 آمار و گزارش','a:stats')],[btn('👤 مدیریت کاربران','a:users')],[btn('⚙️ تنظیم مدیر بررسی فیش','a:setpay')],[btn('🏠 منوی اصلی','m:home')]];if(mid)await edit(env,cid,mid,'پنل مدیریت همیار:',b);else await inline(env,cid,'پنل مدیریت همیار:',b)}
async function isAdmin(env,cid){
  const id=String(cid||'');
  if(id.startsWith('telegram:'))return !!env.TELEGRAM_ADMIN_ID&&id.slice(9)===String(env.TELEGRAM_ADMIN_ID);
  return !!env.ADMIN_ID && id===String(env.ADMIN_ID);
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
    await ensureExamSchema(env);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM withdrawals WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM payments WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM subscriptions WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM grade_subscriptions WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM daily_exam_usage WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM exam_question_history WHERE chat_id=?').bind(id),
    env.DB.prepare('DELETE FROM exam_history_v2 WHERE chat_id=?').bind(id),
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
  const isTelegram=String(cid).startsWith('telegram:'),link=isTelegram?(env.TELEGRAM_BOT_USERNAME?`https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=ref_${code}`:''):`https://splus.ir/${env.BOT_USERNAME||'hamyarr_bot'}?start=ref_${code}`;
  const credit=Number(balance?.credit||0),total=Number(stats?.total||0),bought=Number(stats?.bought||0);
  const text=`💰 پنل درآمدزایی همیار\n\n💳 اعتبار قابل تسویه\n${credit.toLocaleString('fa-IR')} تومان\n\n👥 آمار دعوت‌ها\nدعوت‌شده: ${total.toLocaleString('fa-IR')} نفر\nخریدار اشتراک: ${bought.toLocaleString('fa-IR')} نفر\n\n🔑 کد دعوت اختصاصی شما\n${code}\n\n🔗 لینک دعوت\n${link||'نام کاربری ربات هنوز توسط مدیر تنظیم نشده است.'}\n\nحداقل درخواست تسویه: ${Number(env.MIN_WITHDRAW||100000).toLocaleString('fa-IR')} تومان`;
  const buttons=[[btn('💸 درخواست تسویه','m:withdraw')],[btn('🔄 به‌روزرسانی اعتبار','m:invite')],[btn('🏠 منوی اصلی','m:home')]];
  return mid?edit(env,cid,mid,text,buttons):inline(env,cid,text,buttons);
}
// ───── فهرست فشرده بانک سؤال ─────
// برای هر «پایه/درس» فقط یک ردیف ذخیره می‌شود (فصل، بخش، سطح و شناسه سؤال‌ها)،
// تا مراحل ساخت آزمون مجبور به خواندن خود بانک نباشند.
// با هر افزودن/ویرایش/حذف سؤال، تریگرها فهرست را باطل می‌کنند و در اولین استفاده بعدی دوباره ساخته می‌شود.
const EXAM_SCHEMA=[
  "CREATE TABLE IF NOT EXISTS quiz_catalog (grade TEXT NOT NULL, subject TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(grade, subject))",
  "CREATE TABLE IF NOT EXISTS quiz_catalog_state (id INTEGER PRIMARY KEY, built_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS exam_history_v2 (chat_id TEXT PRIMARY KEY, ids TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TRIGGER IF NOT EXISTS quiz_catalog_dirty_insert AFTER INSERT ON quiz_questions BEGIN DELETE FROM quiz_catalog_state WHERE id=1; END",
  "CREATE TRIGGER IF NOT EXISTS quiz_catalog_dirty_update AFTER UPDATE ON quiz_questions BEGIN DELETE FROM quiz_catalog_state WHERE id=1; END",
  "CREATE TRIGGER IF NOT EXISTS quiz_catalog_dirty_delete AFTER DELETE ON quiz_questions BEGIN DELETE FROM quiz_catalog_state WHERE id=1; END",
];
let examSchemaReady=false;
async function ensureExamSchema(env){
  if(examSchemaReady)return;
  await env.DB.batch(EXAM_SCHEMA.map(q=>env.DB.prepare(q)));
  examSchemaReady=true;
}
const sqlClean=c=>`TRIM(REPLACE(REPLACE(REPLACE(COALESCE(${c},''),char(13),' '),char(10),' '),'  ',' '))`;
// کل ساخت داخل SQL انجام می‌شود تا CPU خود Worker (محدود در پلن رایگان) مصرف نشود.
async function rebuildExamCatalog(env){
  const same=['question','option1','option2','option3','option4'].map(sqlClean).join(',');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM quiz_catalog'),
    env.DB.prepare(`INSERT INTO quiz_catalog(grade,subject,data)
      SELECT g,s,json_group_array(json_object('c',c,'s',sec,'d',d,'q',json(q))) FROM (
        SELECT g,s,c,sec,d,json_group_array(json_array(id,canon)) AS q FROM (
          SELECT id,TRIM(grade) AS g,TRIM(subject) AS s,TRIM(chapter) AS c,TRIM(COALESCE(section,'')) AS sec,difficulty AS d,
            MIN(id) OVER (PARTITION BY TRIM(grade),TRIM(subject),${same}) AS canon
          FROM quiz_questions
        ) GROUP BY g,s,c,sec,d
      ) GROUP BY g,s`),
    env.DB.prepare('INSERT OR REPLACE INTO quiz_catalog_state(id,built_at) VALUES(1,?)').bind(now()),
    env.DB.prepare(UPSERT_SETTING).bind('quiz_catalog_built_at',String(Date.now()))
  ]);
}
async function ensureExamCatalog(env){
  await ensureExamSchema(env);
  if(await env.DB.prepare('SELECT id FROM quiz_catalog_state WHERE id=1').first())return;
  // هنگام حذف‌های پشت‌سرهم، فهرست قبلی تا ۱۰ دقیقه استفاده می‌شود تا بانک مدام از نو خوانده نشود.
  const built=await env.DB.prepare("SELECT value FROM bot_settings WHERE key='quiz_catalog_built_at'").first();
  if(Date.now()-Number(built?.value||0)<600000)return;
  await rebuildExamCatalog(env);
}
async function forceExamCatalogRefresh(env){
  await ensureExamSchema(env);
  await env.DB.batch([env.DB.prepare('DELETE FROM quiz_catalog_state'),env.DB.prepare("DELETE FROM bot_settings WHERE key='quiz_catalog_built_at'")]);
}
async function examGroups(env,grade,subject){
  const g=String(grade??'').trim(),s=String(subject??'').trim();
  if(!g||!s)return [];
  await ensureExamCatalog(env);
  const row=await env.DB.prepare('SELECT data FROM quiz_catalog WHERE grade=? AND subject=?').bind(g,s).first();
  return row?JSON.parse(row.data).map(x=>({chapter:x.c,section:x.s,difficulty:x.d,q:x.q})):[];
}
// شناسه سؤال‌های غیرتکراری محدوده انتخابی (بدون خواندن متن سؤال‌ها).
function examPool(groups,p,difficulty){
  const seen=new Set(),out=[];
  for(const group of filterExamRange(groups,p)){
    if(difficulty&&group.difficulty!==difficulty)continue;
    for(const [id,canon] of group.q){if(seen.has(canon))continue;seen.add(canon);out.push({id,canon});}
  }
  return out;
}
async function examCatalogAll(env){
  await ensureExamCatalog(env);
  const r=await env.DB.prepare('SELECT grade,subject,data FROM quiz_catalog').all();
  return (r.results||[]).flatMap(row=>JSON.parse(row.data).map(x=>({grade:row.grade,subject:row.subject,chapter:x.c,section:x.s,difficulty:x.d,q:x.q})));
}
async function examHistory(env,cid){
  const row=await env.DB.prepare('SELECT ids FROM exam_history_v2 WHERE chat_id=?').bind(String(cid)).first();
  if(row)return JSON.parse(row.ids);
  // انتقال تاریخچه قدیمی؛ فقط تا اولین آزمون جدید هر کاربر اجرا می‌شود.
  const old=await env.DB.prepare('SELECT question_id FROM exam_question_history WHERE chat_id=? ORDER BY used_at DESC LIMIT 500').bind(String(cid)).all();
  return (old.results||[]).map(x=>Number(x.question_id));
}
async function examDistinct(env,field,filters={}){
  if(field==='chapter'){
    const groups=await examGroups(env,filters.grade,filters.subject);
    return sortChapters([...new Set(groups.map(x=>x.chapter).filter(Boolean))]);
  }
  await ensureExamCatalog(env);
  if(field==='grade'){
    const r=await env.DB.prepare('SELECT DISTINCT grade AS value FROM quiz_catalog ORDER BY grade').all();
    return (r.results||[]).map(x=>x.value).filter(Boolean);
  }
  if(field==='subject'){
    const r=await env.DB.prepare('SELECT subject AS value FROM quiz_catalog WHERE grade=? ORDER BY subject').bind(String(filters.grade??'').trim()).all();
    return (r.results||[]).map(x=>x.value).filter(Boolean);
  }
  throw Error('فیلتر نامعتبر است.');
}
// سؤال‌های تکراری بانک (مثلاً بارگذاری دوباره یک فایل) نباید دوبار در یک آزمون بیایند.
function uniqueQuestions(rows){const seen=new Set(),out=[];for(const q of rows){const key=[q.question,q.option1,q.option2,q.option3,q.option4].map(x=>String(x||'').replace(/\s+/g,' ').trim()).join('\u0001');if(seen.has(key))continue;seen.add(key);out.push(q)}return out}
// یکسان‌سازی متن‌های اکسل؛ فاصله انتهایی، نیم‌فاصله و تفاوت حروف عربی/فارسی
// نباید باعث شود گزینه‌ای که کاربر انتخاب کرده در مرحله ساخت محدوده پیدا نشود.
function examKey(value){return String(value??'').normalize('NFKC').replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\u0640]/g,'').replace(/[\u200c\u200f\ufeff]/g,' ').replace(/\s+/g,' ').trim();}
// ترتیب بخش‌ها بر اساس کوچک‌ترین شناسه سؤال هر بخش حفظ می‌شود.
async function examScopePairs(env,p){
 const map=new Map();
 for(const x of await examGroups(env,p.grade,p.subject)){
  if(!x.chapter)continue;
  const key=x.chapter+'\u0001'+x.section,first=Math.min(...x.q.map(a=>a[0])),item=map.get(key);
  if(!item)map.set(key,{chapter:x.chapter,section:x.section,first_id:first});else item.first_id=Math.min(item.first_id,first);
 }
 return [...map.values()].sort((a,b)=>a.first_id-b.first_id);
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
function filterExamRange(rows,p){
 if(Array.isArray(p.range_pairs)&&p.range_pairs.length){
  const pairSet=new Set(p.range_pairs.map(x=>examKey(x.chapter)+'\u0001'+examKey(x.section)));
  return rows.filter(x=>pairSet.has(examKey(x.chapter)+'\u0001'+examKey(x.section)));
 }
 const range=Array.isArray(p.chapter_range)?p.chapter_range:[];
 if(range.length){const set=new Set(range.map(examKey));return rows.filter(x=>set.has(examKey(x.chapter)));}
 if(p.chapter)return rows.filter(x=>examKey(x.chapter)===examKey(p.chapter));
 return rows;
}
async function examShow(env,cid,mid,title,stage,options,payload){
  if(!options.length){await clearState(env,cid);return send(env,cid,'برای این محدوده هنوز سؤالی در بانک همیار ثبت نشده است. لطفاً محدوده دیگری انتخاب کنید.');}
  await state(env,cid,'exam_flow',{...payload,stage,options});
  const buttons=options.map((o,i)=>[btn(o.label,`ex:${stage}:${i}`)]);buttons.push([btn('❌ لغو آزمون','m:home')]);
  return mid?edit(env,cid,mid,title,buttons):inline(env,cid,title,buttons);
}
async function examStart(env,cid,mid,teacherFormat=''){
  const initial=teacherFormat?{output_format:teacherFormat}:{};const u=await user(env,cid);const hasSub=await active(env,cid);const remaining=hasSub?2:await examTrialRemaining(env,cid);if(!hasSub&&remaining<=0)return requireSub(env,cid,mid);if(u?.user_type==='student'){const grades=[];for(const g of GRADES)if(await gradeActive(env,cid,g))grades.push(g);if(!grades.length&&remaining>0&&GRADES.includes(u.grade))grades.push(u.grade);if(!grades.length)return requireSub(env,cid,mid);if(grades.length>1)return examShow(env,cid,mid,'🧪 ساخت آزمون\n\nپایه موردنظر را انتخاب کنید:','grade',grades.map(value=>({value,label:value})),initial);const grade=grades[0],subjects=await examDistinct(env,'subject',{grade});return examShow(env,cid,mid,`🧪 ساخت آزمون پایه ${grade}\n\nدرس موردنظر را انتخاب کنید:`,'subject',subjects.map(value=>({value,label:value})),{...initial,grade});}const grades=await examDistinct(env,'grade');return examShow(env,cid,mid,'🧪 ساخت آزمون همیار\n\nپایه تحصیلی را انتخاب کنید:','grade',grades.map(value=>({value,label:value})),initial);}
async function examGenerateForStudent(env,cid,p,count,duration,flowMessageId=null){
  count=Number(count);duration=Number(duration);if(!Number.isInteger(count)||count<1||count>20)throw Error('تعداد سؤال باید بین ۱ تا ۲۰ باشد.');const u=await user(env,cid);const isTeacher=u?.user_type==='teacher';const printMode=isTeacher&&p.output_format==='print';if(!printMode&&(!Number.isInteger(duration)||duration<0||duration>300))throw Error('زمان آزمون معتبر نیست.');
  if(!String(p.grade||'').trim()||!String(p.subject||'').trim())throw Error('محدوده آزمون ناقص است.');
  const pool=examPool(await examGroups(env,p.grade,p.subject),p,p.difficulty);
  if(pool.length<count){await deleteChatMessage(env,cid,flowMessageId);const opts=[...new Set([Math.min(5,pool.length),Math.min(10,pool.length),Math.min(15,pool.length),Math.min(20,pool.length)])].filter(n=>n>0);await examShow(env,cid,null,`در این بازه فقط ${pool.length} سؤال موجود است؛ تعداد دیگری انتخاب کنید:`,'count',opts.map(n=>({value:n,label:`${n} سؤال`})),{...p,available:pool.length,duration_minutes:duration});return;}
  const isTrial=!printMode&&!(await active(env,cid));let trialClaimed=false;const date=faDate(new Date());const quota=await env.DB.prepare("INSERT INTO daily_exam_usage(chat_id,usage_date,exam_count) VALUES(?,?,1) ON CONFLICT(chat_id,usage_date) DO UPDATE SET exam_count=exam_count+1 WHERE exam_count<10").bind(String(cid),date).run();if(!(quota.meta?.changes>0)){const used=await env.DB.prepare('SELECT exam_count FROM daily_exam_usage WHERE chat_id=? AND usage_date=?').bind(String(cid),date).first();throw Error(`سهمیه روزانه شما تکمیل شده است (${Number(used?.exam_count||10)} از ۱۰ آزمون). فردا دوباره تلاش کنید.`)}if(isTrial){trialClaimed=await claimExamTrial(env,cid);if(!trialClaimed){await env.DB.prepare('UPDATE daily_exam_usage SET exam_count=MAX(0,exam_count-1) WHERE chat_id=? AND usage_date=?').bind(String(cid),date).run();throw Error('سهمیه دو آزمون آزمایشی شما به پایان رسیده است. برای ساخت آزمون بیشتر، اشتراک تهیه کنید.')}}
  try{
    const history=await examHistory(env,cid);const used=new Set(history);const isUsed=q=>used.has(q.id)||used.has(q.canon);const fresh=pool.filter(q=>!isUsed(q));const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};shuffle(fresh);const fallback=shuffle(pool.filter(isUsed));const picked=fresh.slice(0,count);if(picked.length<count)picked.push(...fallback.slice(0,count-picked.length));
    // تنها خواندن از بانک سؤال: همان سؤال‌های انتخاب‌شده (حداکثر ۲۰ ردیف).
    const found=await env.DB.prepare(`SELECT id,grade,subject,chapter,section,difficulty,question,option1,option2,option3,option4,correct_option,explanation FROM quiz_questions WHERE id IN (${picked.map(()=>'?').join(',')})`).bind(...picked.map(q=>q.id)).all();
    const byId=new Map((found.results||[]).map(q=>[Number(q.id),q]));const chosen=picked.map(q=>byId.get(q.id)).filter(Boolean);
    if(chosen.length!==count){await forceExamCatalogRefresh(env);throw Error('بانک سؤال همین حالا به‌روزرسانی شد؛ لطفاً دوباره آزمون بسازید.');}
    // meta فقط فیلدهای لازم صفحه را دارد؛ قبلاً کل state ربات (از جمله فهرست دکمه‌ها: options) داخل فایل HTML ریخته می‌شد.
    const rangeList=Array.isArray(p.chapter_range)?p.chapter_range:[],chapterLabel=p.chapter_start?`${p.chapter_start} / ${p.section_start||'ابتدا'} تا ${p.chapter_end} / ${p.section_end||'انتها'}`:(rangeList.length>1?`${rangeList[0]} تا ${rangeList.at(-1)}`:(rangeList[0]||p.chapter||''));
    const meta={grade:p.grade||'',subject:p.subject||'',chapter:chapterLabel,section:p.section||'',difficulty:p.difficulty||'',chapter_range:rangeList,duration_minutes:duration,chat_id:String(cid)};
    if(printMode){const stamp=Date.now();const qbytes=new TextEncoder().encode(buildTeacherPrintHtml(chosen,meta,false));const abytes=new TextEncoder().encode(buildTeacherPrintHtml(chosen,meta,true));await sendBinaryDocument(env,cid,qbytes,`hamyar-questions-${stamp}.html`,`🖨 فایل ۱ از ۲: برگه سؤالات | ${p.grade} ـ ${p.subject} | ${count} سؤال\n🌐 برای باز کردن فایل HTML، استفاده از Google Chrome پیشنهاد می‌شود.`);await sendBinaryDocument(env,cid,abytes,`hamyar-answer-key-${stamp}.html`,`🗝 فایل ۲ از ۲: پاسخ‌نامه معلم | ${p.grade} ـ ${p.subject}\n🌐 برای باز کردن فایل HTML، استفاده از Google Chrome پیشنهاد می‌شود.`);}else{const html=buildOfflineExamHtml(chosen,meta);await sendBinaryDocument(env,cid,new TextEncoder().encode(html),`hamyar-exam-${Date.now()}.html`,`🧪 آزمون HTML آماده شد\n📚 ${p.grade} | ${p.subject}\n📝 ${count} سؤال | ⏱ زمان را در شروع آزمون تعیین کنید\nساخته‌شده توسط همیار بات\n🌐 پیشنهاد: برای باز کردن صحیح فایل آزمون و نمایش بهتر فرمول‌ها، از مرورگر Google Chrome استفاده کنید.`);}
    // پس از ارسال موفق فایل(ها)، پیام انتخاب مرحله آخر حذف می‌شود تا گفت‌وگو خلوت بماند.
    await deleteChatMessage(env,cid,flowMessageId);
    // تاریخچه فقط پس از ارسال موفق ثبت می‌شود (قبلاً اگر ارسال فایل شکست می‌خورد، سؤال‌هایی که دانش‌آموز هرگز دریافت نکرده بود «مصرف‌شده» حساب می‌شدند) و به‌صورت یک batch انجام می‌شود تا سقف تعداد کوئری D1 پر نشود.
    try{const ids=chosen.map(q=>Number(q.id)),fresh500=[...new Set([...ids,...history])].slice(0,500);await env.DB.prepare('INSERT INTO exam_history_v2(chat_id,ids,updated_at) VALUES(?,?,?) ON CONFLICT(chat_id) DO UPDATE SET ids=excluded.ids,updated_at=excluded.updated_at').bind(String(cid),JSON.stringify(fresh500),now()).run()}catch(historyError){await log(env,cid,'exam_history_error',String(historyError),'error')}
    await log(env,cid,'student_exam_sent',`grade=${p.grade}; subject=${p.subject}; count=${chosen.length}; requested=${count}; duration=${duration}; teacher=${u?.user_type==='teacher'}; trial=${isTrial}`);await clearState(env,cid);
  }catch(e){await env.DB.prepare('UPDATE daily_exam_usage SET exam_count=MAX(0,exam_count-1) WHERE chat_id=? AND usage_date=?').bind(String(cid),date).run();if(trialClaimed)await releaseExamTrial(env,cid);throw e;}
}

async function handleExamCallback(env,cid,mid,data){
  const st=await getState(env,cid);if(st.action!=='exam_flow')return send(env,cid,'مرحله ساخت آزمون منقضی شده است. از منوی همیار دوباره شروع کنید.');
  const p=st.payload||{},parts=data.split(':'),stage=parts[1],idx=Number(parts[2]);
  // جلوگیری از کلیک روی دکمه‌های مرحله قبلی؛ callbackهای قدیمی نباید payload مرحله جدید را خراب کنند.
  if(p.stage&&p.stage!==stage){await log(env,cid,'exam_stale_callback',`callback_stage=${stage}; current_stage=${p.stage}`,'warning');return;}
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
    const groups=await examGroups(env,p.grade,p.subject);
    const perLevel={};for(const level of ['آسان','متوسط','سخت'])perLevel[level]=examPool(groups,p,level).length;
    const allCount=examPool(groups,p).length;
    const levels=[{value:'',label:`همه سطح‌ها · ${allCount} سؤال`},...['آسان','متوسط','سخت'].filter(level=>perLevel[level]>0).map(level=>({value:level,label:`${level} · ${perLevel[level]} سؤال`}))];
    return examShow(env,cid,mid,'سطح دشواری آزمون را انتخاب کنید:','difficulty',levels,p);
  }
  if(stage==='difficulty'){
    p.difficulty=selected.value;
    const available=examPool(await examGroups(env,p.grade,p.subject),p,p.difficulty).length;if(!available){await clearState(env,cid);return send(env,cid,'در این محدوده سؤالی با این سطح دشواری ثبت نشده است. دوباره آزمون را با سطح دیگری بسازید.');}
    const counts=[5,10,15,20].filter(n=>n<=available);if(available<5)counts.push(available);
    p.available=available;
    return examShow(env,cid,mid,`تعداد سؤال را انتخاب کنید.\n\nسؤال موجود در این محدوده: ${available}`,'count',counts.sort((a,b)=>a-b).map(n=>({value:n,label:`${n} سؤال`})),p);
  }
  if(stage==='count'){
    p.count=Number(selected.value);if(!Number.isInteger(p.count)||p.count<1||p.count>20)return send(env,cid,'تعداد سؤال نامعتبر است.');
    const who=await user(env,cid);
    if(who?.user_type==='teacher'&&!p.output_format)return examShow(env,cid,mid,'نوع خروجی آزمون را انتخاب کنید:','format',[{value:'print',label:'🖨 آزمون چاپی (دو فایل)'},{value:'html',label:'💻 آزمون HTML تعاملی'}],p);
    if(who?.user_type==='teacher'&&p.output_format==='print'){try{return await examGenerateForStudent(env,cid,p,Number(p.count),0,mid)}catch(e){await clearState(env,cid);return send(env,cid,'ساخت آزمون چاپی ناموفق بود: '+String(e.message||e).slice(0,180));}}
    try{return await examGenerateForStudent(env,cid,p,Number(p.count),0,mid)}catch(e){await clearState(env,cid);return send(env,cid,'ساخت آزمون ناموفق بود: '+String(e.message||e).slice(0,180));}
  }
  if(stage==='format'){
    p.output_format=selected.value;
    if(selected.value==='print'){try{return await examGenerateForStudent(env,cid,p,Number(p.count),0,mid)}catch(e){await clearState(env,cid);return send(env,cid,'ساخت آزمون چاپی ناموفق بود: '+String(e.message||e).slice(0,180));}}
    try{return await examGenerateForStudent(env,cid,p,Number(p.count),0,mid)}catch(e){await clearState(env,cid);return send(env,cid,'ساخت آزمون ناموفق بود: '+String(e.message||e).slice(0,180));}
  }
  if(stage==='duration'){
    const duration=Number(selected.value),count=Number(p.count);
    try{return await examGenerateForStudent(env,cid,p,count,duration,mid)}catch(e){await log(env,cid,'student_exam_error',String(e),'error');await clearState(env,cid);return send(env,cid,'ساخت یا ارسال فایل آزمون با خطا روبه‌رو شد: '+String(e.message||e).slice(0,220));}
  }
  return send(env,cid,'مرحله ناشناخته است.');
}

async function handleCallback(env,cb){let m=cb.message||{},cid=m.chat?.id,mid=m.message_id,data=cb.data||'';if(!cid)return;if(!cb.__acknowledged)bg(env,api(env,'answerCallbackQuery',{callback_query_id:cb.id,chat_id:cid}));log(env,cid,'callback',data);let u=await user(env,cid),admin=await isAdmin(env,cid),reviewAction=data==='a:payments'||data.startsWith('a:payok:')||data.startsWith('a:payno:'),payReviewer=admin||(reviewAction&&await canReviewPayments(env,cid));if(u?.is_blocked&&!admin)return send(env,cid,'⛔ دسترسی حساب شما محدود شده است.');if(data==='mig:cancel'){await clearState(env,cid);return send(env,cid,'عملیات مهاجرت لغو شد. هیچ تغییری در اشتراک‌ها ایجاد نشد.')}if(data.startsWith('mig:confirm:')){const raw=data.slice('mig:confirm:'.length);const st=await getState(env,cid);if(st.action!=='subscription_migration_confirm'||String(st.payload?.token||'')!==raw)return send(env,cid,'درخواست تأیید معتبر نیست یا منقضی شده است. لینک مهاجرت را دوباره باز کنید.');return completeSubscriptionMigration(env,cid,raw)}if(data.startsWith('reg:type:')){let kind=data.split(':')[2];if(!['student','teacher'].includes(kind))return;const oldUser=await user(env,cid);if(oldUser?.role_selected&&await purchased(env,cid))return send(env,cid,'تغییر نقش یا پایه پس از اولین خرید فقط از طریق پشتیبانی انجام می‌شود. به @Akh_kh پیام دهید.');await env.DB.prepare('UPDATE users SET user_type=?,grade=?,field=?,is_approved=1,role_selected=1 WHERE chat_id=?').bind(kind,'','',String(cid)).run();if(kind==='student'){await edit(env,cid,mid,'پایه تحصیلی خود را انتخاب کنید:',GRADES.map(g=>[btn(g,'reg:grade:'+g)]))}else await menu(env,cid,mid);return}if(data.startsWith('reg:grade:')){let g=data.slice(10);if(!GRADES.includes(g))return;await env.DB.prepare('UPDATE users SET grade=?,role_selected=1 WHERE chat_id=?').bind(g,String(cid)).run();await menu(env,cid,mid);return}if(!admin&&!payReviewer&&!authenticated(u))return start(env,cid,mid);
if(data==='m:exam'||data==='m:exam:print'||data==='m:exam:html'){if(!['student','teacher'].includes(u?.user_type))return send(env,cid,'این بخش مخصوص دانش‌آموز و معلم است.');if(data==='m:exam:print'&&!(await active(env,cid)))return requireSub(env,cid,mid);if(!(await active(env,cid))&&(await examTrialRemaining(env,cid))<=0)return requireSub(env,cid,mid);return examStart(env,cid,mid,data==='m:exam:print'?'print':data==='m:exam:html'?'html':'')}if(data.startsWith('ex:'))return handleExamCallback(env,cid,mid,data);if(data==='m:home'){await clearState(env,cid);return menu(env,cid,mid)}if(data==='m:payment')return paymentMenu(env,cid,mid);if(data==='p:buy'){const st=await getState(env,cid);if(st.action!=='purchase_select')return paymentMenu(env,cid,mid);const p=st.payload||{};if(!['teacher','grade','grade_bundle'].includes(p.purchase_type))return paymentMenu(env,cid,mid);let amount=p.purchase_type==='teacher'?369000:p.purchase_type==='grade'?(p.purchase_grade===u.grade?99000:69000):p.purchase_type==='grade_bundle'?String(p.purchase_grade||'').split('|').filter(g=>GRADES.includes(g)).length*69000:99000;const methodRow=await env.DB.prepare("SELECT value FROM bot_settings WHERE key='payment_method'").first();const method=methodRow?.value||'bale';if(method==='card'){const card=(await env.DB.prepare("SELECT value FROM bot_settings WHERE key='payment_card'").first())?.value||'';const holder=(await env.DB.prepare("SELECT value FROM bot_settings WHERE key='payment_holder'").first())?.value||'';if(!/^\d{16}$/.test(card)||!holder)return send(env,cid,'اطلاعات کارت‌به‌کارت هنوز توسط مدیر در پنل سایت تنظیم نشده است.');await state(env,cid,'receipt_wait',{amount,purchase_type:p.purchase_type,purchase_grade:p.purchase_grade||'',gateway:'manual'});return inline(env,cid,`💳 پرداخت کارت‌به‌کارت\nمبلغ: ${amount.toLocaleString('fa-IR')} تومان\nشماره کارت: ${card}\nبه نام: ${holder}\n\nپس از واریز، تصویر فیش یا PDF را همین‌جا ارسال کنید.`,[[btn('لغو','m:home')]]);}if(!env.BALE_BOT_USERNAME||!env.BALE_PROVIDER_TOKEN)return send(env,cid,'درگاه بله هنوز توسط مدیر پیکربندی نشده است.');const paymentRef=crypto.randomUUID().replace(/-/g,'');await env.DB.prepare("INSERT INTO payments(chat_id,amount,status,created_at,receipt_type,gateway,payment_ref,purchase_type,purchase_grade) VALUES(?,?,'pending',?,'invoice','bale',?,?,?)").bind(String(cid),amount,now(),paymentRef,p.purchase_type,p.purchase_grade||null).run();const link=`https://ble.ir/${env.BALE_BOT_USERNAME}?start=pay_${paymentRef}`;return inline(env,cid,`پرداخت اشتراک همیار\nنوع خرید: ${p.purchase_type==='teacher'?'معلم':p.purchase_type==='grade_bundle'?'پایه‌های '+String(p.purchase_grade||'').split('|').join(' و '):'پایه '+p.purchase_grade}\nمبلغ: ${amount.toLocaleString('fa-IR')} تومان (${(amount*10).toLocaleString('fa-IR')} ریال)`,[[{text:'باز کردن پرداخت در بله',url:link}],[btn('↩️ بازگشت','m:payment')]]);}

if(data==='p:receipt'){await state(env,cid,'receipt_wait');return send(env,cid,'ارسال فیش دستی غیرفعال است؛ لطفاً از پرداخت کیف پول بله استفاده کنید.')}if(data==='m:profile'){let exp=await env.DB.prepare('SELECT expires_at,updated_at FROM subscriptions WHERE chat_id=?').bind(String(cid)).first();const isActive=await active(env,cid);const expiry=exp?.expires_at?faDateTime(exp.expires_at):'—';const started=exp?.updated_at?faDateTime(exp.updated_at):'—';let text=`👤 پروفایل\nنام: ${u.first_name||'—'}\nنقش: ${u.user_type==='student'?'دانش‌آموز': 'معلم'}\nپایه اصلی: ${u.grade||'—'}\nوضعیت اشتراک: ${isActive?'فعال':'غیرفعال'}\nتاریخ شروع/تمدید: ${started}\nتاریخ پایان: ${expiry}`;let buttons=[];if(!(await purchased(env,cid))){buttons.push([btn('✏️ تغییر نقش / پایه','profile:editrole')]);}else{text+='\n\nبرای تغییر نقش یا پایه پس از خرید، به @Akh_kh پیام دهید.';}if(u.user_type==='student'){const gs=await env.DB.prepare('SELECT grade,expires_at FROM grade_subscriptions WHERE chat_id=? AND is_active=1 ORDER BY grade').bind(String(cid)).all();const activeGrades=[];for(const g of GRADES)if(await gradeActive(env,cid,g))activeGrades.push(g);text+='\nپایه‌های دارای اشتراک فعال: '+(activeGrades.join('، ')||'هیچ‌کدام');if(!activeGrades.includes(u.grade))buttons.push([btn('خرید/تمدید پایه اصلی '+u.grade+' | ۹۹٬۰۰۰ تومان','profile:buyprimary')]);const unownedGrades=GRADES.filter(x=>x!==u.grade&&!activeGrades.includes(x));for(const g of unownedGrades)buttons.push([btn('خرید پایه '+g+' | ۶۹٬۰۰۰ تومان','profile:buygrade:'+g)]);if(unownedGrades.length>1)buttons.push([btn('🛒 خرید هر دو پایه دیگر | '+(unownedGrades.length*69000).toLocaleString('fa-IR')+' تومان','profile:buyall')]);}if(isActive)buttons.push([btn('🔁 مهاجرت اشتراک به تلگرام یا سروش','profile:migrate')]);buttons.push([btn('🏠 منوی اصلی','m:home')]);return edit(env,cid,mid,text,buttons)}if(data==='profile:migrate'){if(!await activeForChat(env,cid))return send(env,cid,'مهاجرت فقط برای اشتراک فعال امکان‌پذیر است.');return edit(env,cid,mid,'مقصد مهاجرت اشتراک را انتخاب کنید. اشتراک در حساب فعلی غیرفعال و در مقصد فعال خواهد شد.',[[btn('✈️ مهاجرت به تلگرام','profile:migrate:telegram')],[btn('✈️ مهاجرت به سروش','profile:migrate:soroush')],[btn('↩️ بازگشت','m:profile')]])}if(data==='profile:migrate:telegram'||data==='profile:migrate:soroush'){const target=data.endsWith('telegram')?'telegram':'soroush';const created=await createSubscriptionMigration(env,cid,target);if(!created.ok)return send(env,cid,created.message);return edit(env,cid,mid,`🔗 لینک مهاجرت اشتراک به ${target==='telegram'?'تلگرام':'سروش'} آماده است.

${created.link}

لینک را فقط در حساب مقصد خود باز کنید. پس از بازشدن ربات مقصد، هشدار مهاجرت نمایش داده می‌شود و انتقال فقط با تأیید نهایی شما انجام خواهد شد.

⏳ اعتبار لینک: ۱۵ دقیقه
⚠️ پس از مهاجرت، اشتراک حساب فعلی غیرفعال می‌شود. مهاجرت مجدد پس از ۷ روز امکان‌پذیر است.`,[[{text:'🚀 باز کردن ربات مقصد',url:created.link}],[btn('↩️ بازگشت به پروفایل','m:profile')]])}if(data==='profile:editrole'){if(await purchased(env,cid))return send(env,cid,'برای تغییر نقش یا پایه پس از خرید، به @Akh_kh پیام دهید.');return edit(env,cid,mid,'نقش جدید را انتخاب کنید:',[[btn('🎓 دانش‌آموز','reg:type:student')],[btn('👩‍🏫 معلم','reg:type:teacher')],[btn('↩️ بازگشت','m:profile')]])}if(data.startsWith('profile:buygrade:')){if(u.user_type!=='student')return;const grade=data.slice('profile:buygrade:'.length);if(!GRADES.includes(grade)||grade===u.grade)return send(env,cid,'پایه انتخابی معتبر نیست.');await state(env,cid,'purchase_select',{purchase_type:'grade',purchase_grade:grade});return inline(env,cid,`خرید دسترسی پایه ${grade}\nمبلغ: ۶۹٬۰۰۰ تومان`,[[btn('ادامه و پرداخت','p:buy')],[btn('بازگشت به پروفایل','m:profile')]])}if(data==='profile:buyprimary'){if(u.user_type!=='student')return;await state(env,cid,'purchase_select',{purchase_type:'grade',purchase_grade:u.grade});return inline(env,cid,`خرید/تمدید پایه اصلی ${u.grade}\nمبلغ: ۹۹٬۰۰۰ تومان`,[[btn('ادامه و پرداخت','p:buy')],[btn('بازگشت به پروفایل','m:profile')]])}if(data==='profile:buyall'){if(u.user_type!=='student')return;const activeGrades=[];for(const g of GRADES)if(await gradeActive(env,cid,g))activeGrades.push(g);const grades=GRADES.filter(g=>g!==u.grade&&!activeGrades.includes(g));if(grades.length<2)return send(env,cid,'برای خرید هم‌زمان، دست‌کم دو پایه دیگر باید فاقد اشتراک فعال باشند.');await state(env,cid,'purchase_select',{purchase_type:'grade_bundle',purchase_grade:grades.join('|')});return inline(env,cid,`خرید هم‌زمان پایه‌های ${grades.join(' و ')}\nمبلغ: ${(grades.length*69000).toLocaleString('fa-IR')} تومان`,[[btn('ادامه و پرداخت','p:buy')],[btn('بازگشت به پروفایل','m:profile')]])}if(data==='m:motivation'){return motivation(env,cid);}if(data==='m:tools'){if(!(await active(env,cid)))return requireSub(env,cid,mid);return showTools(env,cid,mid)}if(data==='m:lessons')return send(env,cid,'بخش درسنامه در حال حاضر غیرفعال است. محتوای ذخیره‌شده حذف نشده است.');if(data==='m:samples')return send(env,cid,'بخش نمونه‌سؤال فعلاً غیرفعال است.');if(data==='m:invite')return revenuePanel(env,cid,mid);if(data==='rev:accept'){await env.DB.prepare('UPDATE users SET revenue_terms_accepted_at=COALESCE(revenue_terms_accepted_at,?) WHERE chat_id=?').bind(now(),String(cid)).run();return revenuePanel(env,cid,mid)}if(data==='rev:decline')return edit(env,cid,mid,'شرایط درآمدزایی پذیرفته نشد. هر زمان خواستید می‌توانید دوباره وارد این بخش شوید.',[[btn('↩️ بازگشت به درآمدزایی','m:invite')],[btn('🏠 منوی اصلی','m:home')]]);if(data==='m:withdraw'){const revUser=await user(env,cid);if(!revUser?.revenue_terms_accepted_at)return revenuePanel(env,cid,mid);if(!(await active(env,cid)))return revenuePanel(env,cid,mid);const bal=await env.DB.prepare('SELECT COALESCE(referral_credit,0) credit FROM users WHERE chat_id=?').bind(String(cid)).first();const amount=Number(bal?.credit||0);if(amount<Number(env.MIN_WITHDRAW||100000))return send(env,cid,`حداقل مبلغ درخواست تسویه ۱۰۰٬۰۰۰ تومان است.\nاعتبار فعلی شما: ${amount.toLocaleString('fa-IR')} تومان`);await state(env,cid,'withdraw_holder',{amount});return send(env,cid,`مبلغ قابل تسویه: ${amount.toLocaleString('fa-IR')} تومان\nابتدا نام و نام خانوادگی دارنده کارت را ارسال کنید. برای افراد زیر ۱۸ سال، اطلاعات کارت ولی قانونی با اجازه ایشان وارد شود:`)}

if(data.startsWith('student:grade:')){if(u?.user_type!=='student')return;const grade=data.slice('student:grade:'.length),st=await getState(env,cid);if(st.action!=='student_content_grade'||!st.payload.grades?.includes(grade))return send(env,cid,'انتخاب پایه معتبر نیست.');return showStudentSubjects(env,cid,mid,st.payload.kind,grade)}if(data.startsWith('teacher:grade:')){if(u?.user_type!=='teacher')return;const grade=data.slice('teacher:grade:'.length);if(!GRADES.includes(grade))return;const st=await getState(env,cid);if(st.action!=='teacher_content_grade')return;const kind=st.payload.kind;const rows=await env.DB.prepare('SELECT subject,MIN(subject_order) AS ord FROM notes WHERE kind=? AND grade=? GROUP BY subject ORDER BY ord,subject').bind(kind,grade).all();if(!rows.results.length)return send(env,cid,'برای این پایه هنوز محتوایی ثبت نشده است.');await state(env,cid,'nav_subject',{kind,grade,subjects:rows.results.map(x=>x.subject)});return edit(env,cid,mid,'درس موردنظر را انتخاب کنید:',rows.results.map((x,i)=>[btn(x.subject,`c:s:${kind}:${i}`)]))}if(data.startsWith('c:s:')){let [, ,kind,index]=data.split(':'),st=await getState(env,cid),subject=st.payload.subjects?.[Number(index)],grade=st.payload.grade||u.grade;if(!subject)return send(env,cid,'فهرست منقضی شده است؛ دوباره انتخاب کنید.');if(u.user_type==='student'&&!(await gradeActive(env,cid,grade)))return requireSub(env,cid,mid);if(u.user_type==='teacher'&&!(await active(env,cid)))return requireSub(env,cid,mid);let chapters=await env.DB.prepare('SELECT chapter,MIN(chapter_order) AS ord FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=? GROUP BY chapter ORDER BY ord,chapter').bind(kind,grade,u.field||'',subject).all();if(!chapters.results.length){let files=await env.DB.prepare('SELECT * FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=? ORDER BY display_order,id').bind(kind,grade,u.field||'',subject).all();await clearState(env,cid);return sendContent(env,cid,files.results)}const hasCustomOrder=chapters.results.some(x=>Number(x.ord||0)!==0);const ordered=hasCustomOrder?chapters.results.map(x=>x.chapter):sortChapters(chapters.results.map(x=>x.chapter));await state(env,cid,'nav_chapter',{kind,grade,subject,chapters:ordered});return edit(env,cid,mid,'فصل موردنظر را انتخاب کنید:',ordered.map((chapter,i)=>[btn('📖 '+chapter,`c:c:${i}`)]))}if(data.startsWith('c:c:')){let st=await getState(env,cid),chapter=st.payload.chapters?.[Number(data.split(':')[2])];if(!chapter)return send(env,cid,'فهرست منقضی شده است.');let grade=st.payload.grade||u.grade;if(u.user_type==='student'&&!(await gradeActive(env,cid,grade)))return requireSub(env,cid,mid);if(u.user_type==='teacher'&&!(await active(env,cid)))return requireSub(env,cid,mid);let files=await env.DB.prepare('SELECT * FROM notes WHERE kind=? AND grade=? AND (field=? OR field=\'\') AND subject=? AND chapter=? ORDER BY display_order,id').bind(st.payload.kind,grade,u.field||'',st.payload.subject,chapter).all();await clearState(env,cid);return sendContent(env,cid,files.results)}
if(data.startsWith('t:')){
  if(data!=='t:translate'&&data!=='t:back')return send(env,cid,'این ابزار دیگر فعال نیست.');
  if(!(await active(env,cid)))return requireSub(env,cid,mid);
  let a=data.slice(2),st=await getState(env,cid);
  if(st.action==='processing')return edit(env,cid,mid,'⏳ درخواست قبلی شما هنوز در حال پردازش است. لطفاً تا دریافت نتیجه صبر کنید.',[[btn('🏠 منوی اصلی','m:home')]]);
  if(a==='done'){
    if(!['merge','img2pdf'].includes(st.action)||!st.payload.files?.length)return edit(env,cid,mid,'هنوز فایلی دریافت نشده است.',[[btn('↩️ بازگشت به ابزارها','t:back')],[btn('🏠 منوی اصلی','m:home')]]);
    await state(env,cid,'processing',st.payload);return runProcessor(env,cid,st.action,st.payload)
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
      if(attempt<2)await sleep(500*(attempt+1));
    }
  }
  throw lastError||Error('دریافت فایل از سروش ناموفق بود.');
}
async function getTelegramFile(env,fileId,maxBytes=Number(env.MAX_UPLOAD_MB||40)*1024*1024){
  const meta=await telegramRequest(env,'getFile',{file_id:String(fileId)});
  const path=meta.result?.file_path;
  if(!meta.ok||!path)throw Error(meta.description||'تلگرام نشانی دانلود فایل را برنگرداند');
  const r=await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${path}`,{signal:AbortSignal.timeout(45000)});
  if(!r.ok)throw Error('دانلود فایل از تلگرام ناموفق بود ('+r.status+')');
  const declared=Number(r.headers.get('content-length')||0);
  if(declared>maxBytes)throw Error('حجم فایل از سقف مجاز بیشتر است.');
  const bytes=new Uint8Array(await r.arrayBuffer());
  if(!bytes.byteLength||bytes.byteLength>maxBytes)throw Error('فایل خالی یا بزرگ‌تر از سقف مجاز است.');
  return bytes;
}
async function sendBinaryDocument(env,cid,bytes,filename,caption='فایل آماده شد.'){
  if(String(cid).startsWith('telegram:')){
    const form=new FormData();form.set('chat_id',String(cid).slice(9));form.set('caption',caption);form.set('document',new Blob([bytes],{type:'application/octet-stream'}),filename);
    const sent=await telegramRequest(env,'sendDocument',form,true);if(!sent.ok)throw Error(sent.description||'ارسال فایل در تلگرام ناموفق بود');return sent;
  }
  const form=new FormData();form.set('chat_id',String(cid));form.set('caption',caption);form.set('document',new Blob([bytes],{type:'application/octet-stream'}),filename);
  const r=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/sendDocument`,{method:'POST',body:form,signal:AbortSignal.timeout(30000)});
  const j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر هنگام ارسال فایل'}));if(!r.ok||!j.ok)throw Error(j.description||`ارسال فایل ناموفق بود (${r.status})`);return j;
}
async function sendBinaryPhoto(env,cid,bytes,filename,caption='فیش واریزی تسویه همیار',mime='image/jpeg'){
  if(String(cid).startsWith('telegram:')){
    const form=new FormData();form.set('chat_id',String(cid).slice(9));form.set('caption',caption);form.set('photo',new Blob([bytes],{type:mime}),filename);
    const sent=await telegramRequest(env,'sendPhoto',form,true);if(!sent.ok)throw Error(sent.description||'ارسال تصویر در تلگرام ناموفق بود');return sent;
  }
  const form=new FormData();form.set('chat_id',String(cid));form.set('caption',caption);form.set('photo',new Blob([bytes],{type:mime}),filename);const r=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/sendPhoto`,{method:'POST',body:form,signal:AbortSignal.timeout(30000)});const j=await r.json().catch(()=>({ok:false,description:'پاسخ نامعتبر هنگام ارسال عکس'}));if(!r.ok||!j.ok)throw Error(j.description||`ارسال عکس ناموفق بود (${r.status})`);return j
}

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
async function runProcessor(env,cid,action,payload){
  if(!(await active(env,cid)))return requireSub(env,cid);
  // Give the user an honest, operation-specific waiting estimate before expensive work starts.
  const mb=Math.max(0,Number(payload.file_size||payload.total_size||0))/(1024*1024);
  let estimate;
  if(action==='pdf2img') estimate=mb>20?'حدود ۱ تا ۳ دقیقه':'حدود ۳۰ تا ۹۰ ثانیه';
  else if(action==='merge') estimate=mb>20?'حدود ۳۰ تا ۹۰ ثانیه':'حدود ۱۵ تا ۴۵ ثانیه';
  else if(action==='split') estimate=mb>20?'حدود ۲۰ تا ۶۰ ثانیه':'حدود ۱۰ تا ۳۰ ثانیه';
  else estimate=mb>20?'حدود ۲۰ تا ۶۰ ثانیه':'حدود ۱۰ تا ۳۰ ثانیه';
  const started=await send(env,cid,`⏳ فایل دریافت شد؛ پردازش آغاز شد.\n\n🕒 زمان انتظار تقریبی: ${estimate}\nاین زمان با توجه به حجم فایل، تعداد صفحات و سرعت سرویس ممکن است تغییر کند.\n\nلطفاً درخواست را دوباره ارسال نکنید؛ نتیجه همین‌جا اعلام می‌شود.`);
  const progressId=started?.result?.message_id;
  const updateProgress=async message=>{if(progressId)await api(env,'editMessageText',{chat_id:cid,message_id:progressId,text:message}).catch(()=>{});};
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
      const bytes=await load({file_id:payload.file_id});const src=await PDFDocument.load(bytes);const total=src.getPageCount();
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
      const r=await fetch('https://v2.convertapi.com/convert/pdf/to/jpg?Secret='+encodeURIComponent(env.CONVERTAPI_SECRET),{method:'POST',body:form,signal:AbortSignal.timeout(120000)});const j=await r.json();if(!r.ok||!j.Files?.length)throw Error(j.Message||'تبدیل PDF به تصویر ناموفق بود');
      const zip=new JSZip();for(let i=0;i<j.Files.length;i++){const fr=await fetch(j.Files[i].Url,{signal:AbortSignal.timeout(30000)});if(!fr.ok)throw Error('دریافت تصویر تبدیل‌شده ناموفق بود');zip.file(j.Files[i].FileName||`page-${i+1}.jpg`,await fr.arrayBuffer())}
      output=await zip.generateAsync({type:'uint8array',compression:'DEFLATE'});filename='hamyar-pdf-images.zip';caption='🖼 تصاویر صفحات PDF در فایل ZIP';
    }else throw Error('عملیات ناشناخته است.');
    await sendBinaryDocument(env,cid,output,filename,caption);await updateProgress('✅ پردازش با موفقیت انجام شد و فایل خروجی ارسال شد.');await log(env,cid,'file_processed',action);await clearState(env,cid);
  }catch(e){await log(env,cid,'processor_error',String(e),'error');await updateProgress('⚠️ پردازش فایل انجام نشد: '+String(e).slice(0,220)+'\n\nبرای تلاش دوباره، از منوی ابزارها شروع کنید.').catch(()=>{});await clearState(env,cid)}
}
async function handleMessage(env,m){let cid=m.chat?.id;if(!cid)return;let txt=(m.text||'').trim();log(env,cid,'message',`length=${txt.length}`);let stP=getState(env,cid);let u=await user(env,cid);if(!u){await env.DB.prepare('INSERT INTO users(chat_id,first_name,username,created_at,last_seen) VALUES(?,?,?,?,?)').bind(String(cid),m.from?.first_name||'',m.from?.username||'',now(),now()).run();u=await user(env,cid)}else bg(env,env.DB.prepare('UPDATE users SET first_name=?,username=?,last_seen=? WHERE chat_id=?').bind(m.from?.first_name||u.first_name,m.from?.username||u.username,now(),String(cid)).run());if(u?.is_blocked)return send(env,cid,'⛔ دسترسی حساب شما محدود شده است.');if(txt.startsWith('/start')){const mig=txt.match(/^\/start(?:@\w+)?\s+mig_([A-Z0-9]{24})$/i);if(mig)return beginSubscriptionMigration(env,cid,mig[1]);let ref=txt.split('ref_')[1]?.trim();if(ref){let inviter=await env.DB.prepare('SELECT chat_id FROM users WHERE referral_code=? OR chat_id=? LIMIT 1').bind(ref,ref).first();const inviterId=String(inviter?.chat_id||'');if(inviterId&&inviterId!==String(cid)){await env.DB.prepare('INSERT OR IGNORE INTO referrals(inviter_id,invitee_id,created_at) VALUES(?,?,?)').bind(inviterId,String(cid),now()).run();await env.DB.prepare('UPDATE users SET referrer_id=? WHERE chat_id=? AND referrer_id IS NULL').bind(inviterId,String(cid)).run()}}return u?.role_selected&&authenticated(u)?menu(env,cid):start(env,cid)}if(txt==='/admin'&&await isAdmin(env,cid))return adminMenu(env,cid);if(txt==='🏠 منوی اصلی'||txt==='/menu'){await clearState(env,cid);return menu(env,cid);}let st=await stP,p=st.payload;if(['merge','img2pdf','split_range_wait','split_file_wait','pdf2img_wait','processing'].includes(st.action)){await clearState(env,cid);return send(env,cid,'خدمات پردازش PDF از همیار حذف شده‌اند. در حال حاضر فقط سرویس ترجمه فعال است.')}if(!authenticated(u)&&!st.action)return start(env,cid);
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
if(st.action==='receipt_wait'&&(m.photo?.length||m.document)){if(m.document&&!/^(application\/pdf|image\/(jpeg|png))$/i.test(m.document.mime_type||''))return send(env,cid,'لطفاً تصویر فیش یا PDF ارسال کنید.');let file=m.photo?.at(-1)?.file_id||m.document?.file_id,type=m.document?.mime_type==='application/pdf'?'document':'photo';if(String(cid).startsWith('telegram:'))file='telegram:'+String(file||'');let purchase=st.payload||{};let receiptAmount=Number(purchase.amount|| (u.user_type==='teacher'?369000:99000));let ins=await env.DB.prepare("INSERT INTO payments(chat_id,amount,receipt_file_id,status,created_at,receipt_type,gateway,purchase_type,purchase_grade) VALUES(?,?,?, 'pending',?,?, 'manual',?,?)").bind(String(cid),receiptAmount,file,now(),type,purchase.purchase_type||null,purchase.purchase_grade||null).run();let payAdmin=await paymentReviewerId(env);if(payAdmin){let q={id:ins.meta.last_row_id};await inline(env,payAdmin,`فیش جدید از ${u.first_name||cid} | ${Number(env.SUBSCRIPTION_PRICE||99000).toLocaleString('en-US')} تومان`,[[btn('تأیید','a:payok:'+q.id),btn('رد','a:payno:'+q.id)],[btn('📥 فیش‌های در انتظار','a:payments')]]);await api(env,type==='document'?'sendDocument':'sendPhoto',{chat_id:payAdmin,[type]:file})}await clearState(env,cid);return send(env,cid,'✅ فیش شما ثبت شد و پس از بررسی نتیجه اعلام می‌شود.')}
if(st.action==='admin_subject'&&await isAdmin(env,cid)&&txt){const subject=txt.trim();if(subject.length>100)return send(env,cid,'نام دسته حداکثر ۱۰۰ نویسه باشد.');const duplicate=await env.DB.prepare('SELECT subject FROM notes WHERE kind=? AND grade=? AND field=? AND lower(trim(subject))=lower(?) LIMIT 1').bind(p.kind,p.grade,p.field||'',subject).first();if(duplicate){p.subject=duplicate.subject;return adminChapterChoices(env,cid,null,p)}p.subject=subject;await state(env,cid,'admin_chapter',p);return send(env,cid,'نام فصل یا بخش را ارسال کنید:')}
if(st.action==='admin_chapter'&&await isAdmin(env,cid)&&txt){const chapter=txt.trim();if(chapter.length>120)return send(env,cid,'نام فصل حداکثر ۱۲۰ نویسه باشد.');const duplicate=await env.DB.prepare('SELECT chapter FROM notes WHERE kind=? AND grade=? AND field=? AND subject=? AND lower(trim(chapter))=lower(?) LIMIT 1').bind(p.kind,p.grade,p.field||'',p.subject,chapter).first();if(duplicate){p.chapter=duplicate.chapter;return beginAdminFiles(env,cid,p)}p.chapter=chapter;return beginAdminFiles(env,cid,p)}if(st.action==='admin_file'&&await isAdmin(env,cid)&&m.document){if((m.document.mime_type||'').toLowerCase()!=='application/pdf'&&!/\.pdf$/i.test(m.document.file_name||''))return send(env,cid,'فقط فایل PDF ارسال کنید.');if(Number(m.document.file_size||0)>Number(env.MAX_UPLOAD_MB||40)*1024*1024)return send(env,cid,'حجم فایل از سقف مجاز بیشتر است.');p.file_id=String(cid).startsWith('telegram:')?'telegram:'+m.document.file_id:m.document.file_id;p.suggested_title=(m.document.file_name||'فایل جدید').replace(/\.pdf$/i,'');await state(env,cid,'admin_title',p);return send(env,cid,'عنوان فایل را ارسال کنید: '+p.suggested_title)}if(st.action==='admin_title'&&await isAdmin(env,cid)&&txt){if(txt.length>180)return send(env,cid,'عنوان فایل حداکثر ۱۸۰ نویسه باشد.');await env.DB.prepare('INSERT INTO notes(title,kind,grade,field,file_id,file_type,uploaded_by,created_at,subject,chapter) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(txt,p.kind,p.grade,p.field||'',p.file_id,'document',String(cid),now(),p.subject||'',p.chapter||'').run();await state(env,cid,'admin_file',p);return inline(env,cid,'✅ فایل ثبت شد. PDF بعدی را ارسال کنید یا افزودن را تمام کنید.',[[btn('✅ پایان افزودن فایل‌ها','a:adddone')],[btn('↩️ افزودن به دسته دیگر','a:add:'+p.kind)]])}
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
   if((m.document.mime_type||'').toLowerCase()!=='application/pdf'&&!/\\.pdf$/i.test(m.document.file_name||''))return send(env,cid,'برای تقطیع، فقط فایل PDF ارسال کنید.');
   const fileSize=Number(m.document.file_size||0);
   if(fileSize>Number(env.MAX_UPLOAD_MB||40)*1024*1024)return send(env,cid,'حجم فایل از سقف مجاز بیشتر است.');
   return runProcessor(env,cid,'split',{file_id:m.document.file_id,file_size:fileSize,pages:p.pages});
 }
 if(st.action==='pdf2img_wait'&&m.document){
  if((m.document.mime_type||'').toLowerCase()!=='application/pdf'&&!/\.pdf$/i.test(m.document.file_name||''))return send(env,cid,'برای تبدیل PDF به تصویر، فقط فایل PDF ارسال کنید.');
  if(Number(m.document.file_size||0)>Number(env.MAX_UPLOAD_MB||40)*1024*1024)return send(env,cid,'حجم فایل از سقف مجاز بیشتر است.');
  return runProcessor(env,cid,'pdf2img',{file_id:m.document.file_id,file_size:Number(m.document.file_size||0)});
}if(st.action==='translate_wait'&&txt){if(!(await active(env,cid)))return requireSub(env,cid);await clearState(env,cid);return translateAndSend(env,cid,txt)}if(txt)return send(env,cid,'برای استفاده از همیار، از دکمه‌های منو استفاده کنید.');if(m.document||m.photo)return send(env,cid,'ابتدا ابزار مربوط را از منو انتخاب کنید.')}
async function stats(env){
  const c=await env.DB.prepare("SELECT value FROM bot_settings WHERE key='stats_cache_v2'").first();
  try{const v=JSON.parse(c?.value||'null');if(v&&Date.now()-v.at<120000)return v.data}catch{}
  const data=await computeStats(env);
  await env.DB.prepare(UPSERT_SETTING).bind('stats_cache_v2',JSON.stringify({at:Date.now(),data})).run();
  return data;
}
async function computeStats(env){
  const one=(sql,...a)=>env.DB.prepare(sql).bind(...a).first().then(x=>Number(x?.n||0));
  const today=faDate(new Date());
  const users=await one('SELECT COUNT(*) n FROM users');
  // هر کاربر یک بار شمرده می‌شود، چه اشتراک عمومی/معلم داشته باشد چه اشتراک پایه.
  const activeCount=await one("SELECT COUNT(*) n FROM (SELECT chat_id FROM subscriptions WHERE is_active=1 AND julianday(expires_at)>julianday('now') UNION SELECT chat_id FROM grade_subscriptions WHERE is_active=1 AND julianday(expires_at)>julianday('now')) a WHERE EXISTS(SELECT 1 FROM users u WHERE u.chat_id=a.chat_id)");
  // مبالغ در جدول payments به تومان هستند؛ زمان درآمد، زمان تأیید پرداخت است.
  const money=await env.DB.prepare("SELECT COALESCE(SUM(amount),0) total,COALESCE(SUM(CASE WHEN date(COALESCE(reviewed_at,created_at),'+3 hours','+30 minutes')=? THEN amount ELSE 0 END),0) today FROM payments WHERE status='approved'").bind(today).first();
  return {revenue_total:Number(money?.total||0),revenue_today:Number(money?.today||0),users,
    new_today:await one("SELECT COUNT(*) n FROM users WHERE date(created_at,'+3 hours','+30 minutes')=?",today),
    active_subscriptions:activeCount,inactive_subscriptions:users-activeCount,
    pending_payments:await one("SELECT COUNT(*) n FROM payments WHERE status='pending'"),
    notes:await one('SELECT COUNT(*) n FROM notes'),activities:await one('SELECT MAX(id) n FROM activity_log')};
}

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
  if(file.size>20*1024*1024)return json({error:'حجم فایل نباید بیشتر از ۲۰ مگابایت باشد.'},413);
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
    if(out.length>50000)return json({error:'حداکثر ۵۰٬۰۰۰ سؤال در هر بار بارگذاری مجاز است.'},413);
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
const SAHEL_B64='AAEAAAAUAQAABABARkZUTXgv0pYAAAFMAAAAHEdERUYbpRzgAAABaAAAAKpHUE9TTNpnwwAAAhQAACRwR1NVQlr1gOsAACaEAAAF+k1BVEgS82V5AAAsgAAAAPJPUy8ylSeTRgAALXQAAABgY21hcNY2+ZEAAC3UAAAE/mN2dCBVgQRcAAEcLAAAAHxmcGdtOhyOfAABHKgAAA1tZ2FzcAAAABAAARwkAAAACGdseWbCU5VvAAAy1AAAu65oZWFkEbCqqwAA7oQAAAA2aGhlYQ/fA3UAAO68AAAAJGhtdHjLjZVYAADu4AAACDxrZXJufVB+9gAA9xwAAAo+bG9jYXrzrScAAQFcAAAEIG1heHAEag8qAAEFfAAAACBuYW1l2m5pWwABBZwAAAYVcG9zdBrMziAAAQu0AAAQbnByZXBshXpVAAEqGAAAAKMAAAABAAAAANIBJxkAAAAA0X399AAAAADUsK2IAAEAAAAMAAAAmgCiAAIAFwAAAJEAAQCSAJIAAwCTAJUAAQCWAJoAAgCbALkAAQC6AMYAAwDHANYAAQDXANcAAwDYAOAAAQDhAOEAAgDiAVMAAQFUAVQAAgFVAWAAAQFhAWEAAgFiAWIAAQFjAWUAAgFmAWYAAQFnAXEAAgFyAeYAAQHnAe4AAgHvAgAAAQIBAggAAwIJAg4AAQAEAAAAAgAAAAEAjgABAAEAAAABAAAACgHaAhYAFERGTFQAemFyYWIAhmFybW4AqGJyYWkAtGNhbnMAwGNoZXIAzGN5cmwA2Gdlb3IA+GdyZWsBBGhhbmkBEGhlYnIBHGthbmEBKmxhbyABNmxhdG4BQm1hdGgBhm5rbyABkm9nYW0BoHJ1bnIBrHRmbmcBuHRoYWkBxAAEAAAAAP//AAEAAAAWAANLVVIgABZTTkQgABZVUkQgABYAAP//AAMAAQACAAMABAAAAAD//wABAAEABAAAAAD//wABAAEABAAAAAD//wABAAEABAAAAAD//wABAAEAEAACTUtEIAAYU1JCIAAYAAD//wABAAAAAP//AAEAAQAEAAAAAP//AAEAAQAEAAAAAP//AAEAAAAEAAAAAP//AAEAAQAEAAAAAP//AAIAAQACAAQAAAAA//8AAQABAAQAAAAA//8AAQABADQACElTTSAAPEtTTSAAPExTTSAAPE1PTCAAPE5TTSAAPFJPTSAAPFNLUyAAPFNTTSAAPAAA//8AAQAAAAD//wABAAEABAAAAAD//wABAAEABAAAAAD//wACAAEAAgAEAAAAAP//AAEAAQAEAAAAAP//AAEAAQAEAAAAAP//AAEAAQAEAAAAAP//AAEAAQAEa2VybgAaa2VybgAibWFyawAobWttawA0AAAAAgAGAAcAAAABAAYAAAAEAAIAAwAEAAUAAAACAAAAAQAIABIAGgAiACoAMgA6AEIAUAAGAAEAAQBGAAYAAQABAJgABQABAAECYAAEAAEAAQNkAAUAAQABCt4ABAABAAEMrgACAAkABBT0FSIaiBq2AAIAAAABHbYAAQAwACYAAQA6AAwAAwAIAA4AFAABAmb+OQABAlP+wgABAoT+OgABAAMAvAC/AMQAAQADALwAvwDEAAMAAAAOAAAAFAAAABoAAQIWAEYAAQIl/+4AAQJmACwAAQDaAK4AAQEGAAwAFAAqADAANgA8AEIASABOAFQAWgBgAGYAbAByAHgAfgCEAIoAkACWAJwAAQMCC4IAAQJTBr8AAQJRB8EAAQIIBl0AAQIQB0IAAQIwBvIAAQK+CCEAAQHHB+cAAQKJCO8AAQLnCpcAAQLlCXMAAQLoCY8AAQIcBhwAAQI8Bq8AAQHZBzgAAQHcBg0AAQIABncAAQIOBncAAQJeB5sAAQJdCBgAAQAUAJIAugC7AL0AvgDAAMEAwgDDAMUAxgDXAgECAgIDAgQCBQIGAgcCCAABABQAkgC6ALsAvQC+AMAAwQDCAMMAxQDGANcCAQICAgMCBAIFAgYCBwIIABQAAABSAAAAWAAAAF4AAABkAAAAagAAAHAAAAB2AAAAfAAAAIIAAACIAAAAjgAAAJQAAACaAAAAoAAAAKYAAACsAAAAsgAAALgAAAC+AAAAxAABAwIHPQABAn0EgQABAsIE7gABAh0FIgABAlUE7QABAk0FPgABAscF0AABAeUGHQABAp8GkwABAucG2AABAucG2wABAvQG1gABAkkCXQABAjwCVwABAiUCwwABAlQDJwABAk4CmAABAk8DkAABAqwEawABArAD8QABAOIA0gABAOwADAAJABQANgBIAFoAbAB+AJAAogC0AAQACgAQABYAHAABCZ3/CwABBq7/IwABA+v/FQABAUH/IQACAAYADAABA9P/JgABAVn/CwACAAYADAABA8D/LQABAVD/DQACAAYADAABA+H/GQABAXn+7gACAAYADAABA/D/EAABAU3/AgACAAYADAABA9n/EAABAX784AACAAYADAABBAP/PQABAY/85wACAAYADAABA5j/TQABARv++QACAAYADAABA7f/LgABARb/CgACAAIBYQFhAAAB5wHuAAEAAQADALwAvwDEAAMAAAAOAAAAFAAAABoAAQIWAEYAAQIl/+4AAQJmACwAAQdYBx4AAQdiAAwA4gHGAcwB0gHYAd4B5AHqAfAB9gH8AgICCAIOAhQCGgIgAiYCLAIyAjgCPgJEAkoCUAJWAlwCYgJoAm4CdAJ6AoAChgKMApICmAKeAqQCqgKwArYCvALCAsgCzgLUAtoC4ALmAuwC8gL4Av4DBAMKAxADFgMcAyIDKAMuAzQDOgNAA0YDTANSA1gDXgNkA2oDcAN2A3wDggOIA44DlAOaA6ADpgOsA7IDuAO+A8QDygPQA9YD3APiA+gD7gP0A/oEAAQGBAwEEgQYBB4EJAQqBDAENgQ8BEIESAROBFQEWgRgBGYEbARyBHgEfgSEBIoEkASWBJwEogSoBK4EtAS6BMAExgTMBNIE2ATeBOQE6gTwBPYE/AUCBQgFDgUUBRoFIAUmBSwFMgU4BT4FRAVKBVAFVgVcBWIFaAVuBXQFegWABYYFjAWSBZgFngWkBaoFsAW2BbwFwgXIBc4F1AXaBeAF5gXsBfIF+AX+BgQGCgYQBhYGHAYiBigGLgY0BjoGQAZGBkwGUgZYBl4GZAZqBnAGdgZ8BoIGiAaOBpQGmgagBqYGrAayBrgGvgbEBsoG0AbWBtwG4gboBu4G9Ab6BwAHBgcMAAEByv88AAEBMv8LAAEA9v8wAAEBf/0CAAEA9fzgAAEBhP0eAAEA6/8gAAEB9P22AAEBnP8aAAECIP8SAAECG/8JAAEBrPzHAAEB0Py2AAEBrPzHAAEBkP8eAAEBzP8dAAEA4P0xAAEBLv0GAAEB1/zcAAEB3/zZAAEB4fzUAAEBf/zvAAEC0v8lAAEC3f8mAAEBrPypAAEBrPzHAAEAfP87AAECC/8nAAEBk/2PAAECUv80AAECPPywAAEAzvyIAAECJv16AAEBpP8gAAEBJv0uAAECBv1MAAEBFfvGAAEChf8sAAECN/1IAAECjfyqAAEB//ylAAEBof0IAAECb/87AAECUv8SAAECUv8VAAEB+f8qAAEBev7bAAEBpP8gAAEBcPzvAAEBgP0PAAEBpf7NAAEApP49AAEBmv1BAAEBVPyjAAECC/x8AAEB1vy2AAEBy/ynAAEA0f0qAAEA4P0bAAEBcf0XAAEBdP0nAAECUv8PAAECPf8SAAEBR/7vAAEBXv7nAAECVv7PAAECUv8VAAEBTv8RAAEBb/8rAAEEDP1PAAEBx/wRAAECFv8oAAEB+f8qAAEB5PxsAAEB+f8qAAEB5PxsAAEBXv79AAEBc/8mAAEB2PzaAAEB5fzEAAEBNf02AAEBLv00AAEBgf97AAEBgf97AAEBgf97AAEBS/84AAEBgf15AAEBgf97AAEBgf97AAEBgf97AAEBgf97AAEBRf62AAEBgf56AAEBgf97AAEBgf97AAEBgf97AAEBgf97AAEBk/9QAAEBUf8IAAEBWv8WAAEA9/8JAAEBRP8UAAEBiP1VAAEBe/z+AAEA/PzeAAEBSvzVAAEB2vzEAAECF/yOAAEBNP8NAAEBNf8aAAEA+P8WAAEBDv8bAAECV/1tAAECKP18AAEBR/1HAAEBMv0vAAEBjP8aAAECK/81AAEC3f8EAAECtv77AAEBK/8cAAEBQP8MAAEC3/8JAAECuP8CAAEBN/8oAAEBMP8bAAEBe/ydAAEB0PzHAAEDHv07AAEDM/1TAAEBrPzHAAEB0Py1AAEB9f8eAAECF/8hAAEBrPzHAAEBrPzHAAECpv8SAAECpv8SAAEB4f7dAAEBsP75AAEBlf66AAEBfP7aAAEBefz5AAEA1/0AAAEBYPzdAAEBcvyxAAEBy/xvAAEBf/zwAAEDYf75AAEDkv71AAEBbfzUAAEBf/zvAAEC3/7bAAEDZP8CAAECJ/zBAAECJ/y+AAEClv8JAAECpv8UAAEB4fy8AAECH/zPAAEDb/8SAAEDev7yAAEC3P8eAAEDHf8UAAEB9v8aAAEB8P8gAAEC/f8mAAEC8P8mAAEB0v8mAAEB4/8iAAEBovxVAAEB8fyfAAEB3v8ZAAEBy/8ZAAEBc/wgAAECB/ykAAECJf7/AAEB6/8qAAEB5f8wAAECOf8MAAEBSP8MAAEB2v8VAAEB/P0yAAEBxfzpAAEBNf8HAAEBtv8ZAAECff54AAECYv8MAAEBT/77AAEBlP8GAAEA9/1DAAECHvyrAAEAt/8FAAEBHP8JAAEA1fxGAAEA0vzFAAECEf7gAAEB7f7UAAECCf1VAAECG/z3AAEBE/8jAAEBOv8dAAEBfv8FAAEBVP8kAAECPf8OAAEBU/0rAAEBfPzmAAEA+/0hAAEB8fzgAAEB3/zWAAEBCvvCAAEAfvxLAAEBM/1YAAEBKv0OAAED1P6JAAEBMf7YAAEBk/82AAEDr/40AAEBlP6LAAEByv8vAAEBh/yMAAECtP7hAAECCv7KAAECnf7gAAECBfy2AAEA0v79AAIACQCVALkAAADVANYAJQDZAN4AJwDgAOUALQFAAV4AMwFjAeYAUgH2Af4A1gIAAgAA3wIJAgoA4AABAAMAvAC/AMQAAwAAAA4AAAAUAAAAGgABAhYARgABAiX/7gABAmYALAABAOIA0gABAQ4ADAAJABQANgBIAFoAbAB+AJAAogC0AAQACgAQABYAHAABCdUHFwABB5YG1QABA7YHIgABAgwF9QACAAYADAABA88GyQABARAHZwACAAYADAABA8IGzgABAQ0HOQACAAYADAABA9YG9AABAMUIuwACAAYADAABA9oG3AABANgI8gACAAYADAABA9AG4wABAJoGQwACAAYADAABA7gG1gABAJkGXgACAAYADAABA7cGVAABAKMGLQACAAYADAABA9kGbgABAKcGOgACAAIBYQFhAAAB5wHuAAEAAQAUAJIAugC7AL0AvgDAAMEAwgDDAMUAxgDXAgECAgIDAgQCBQIGAgcCCAAUAAAAUgAAAFgAAABeAAAAZAAAAGoAAABwAAAAdgAAAHwAAACCAAAAiAAAAI4AAACUAAAAmgAAAKAAAACmAAAArAAAALIAAAC4AAAAvgAAAMQAAQMCBz0AAQJ9BIEAAQLCBO4AAQIdBSIAAQJVBO0AAQJNBT4AAQLHBdAAAQHlBh0AAQKfBpMAAQLnBtgAAQLnBtsAAQL0BtYAAQJJAl0AAQI8AlcAAQIlAsMAAQJUAycAAQJOApgAAQJPA5AAAQKsBGsAAQKwA/EAAQdYBx4AAQeEAAwA4gHGAcwB0gHYAd4B5AHqAfAB9gH8AgICCAIOAhQCGgIgAiYCLAIyAjgCPgJEAkoCUAJWAlwCYgJoAm4CdAJ6AoAChgKMApICmAKeAqQCqgKwArYCvALCAsgCzgLUAtoC4ALmAuwC8gL4Av4DBAMKAxADFgMcAyIDKAMuAzQDOgNAA0YDTANSA1gDXgNkA2oDcAN2A3wDggOIA44DlAOaA6ADpgOsA7IDuAO+A8QDygPQA9YD3APiA+gD7gP0A/oEAAQGBAwEEgQYBB4EJAQqBDAENgQ8BEIESAROBFQEWgRgBGYEbARyBHgEfgSEBIoEkASWBJwEogSoBK4EtAS6BMAExgTMBNIE2ATeBOQE6gTwBPYE/AUCBQgFDgUUBRoFIAUmBSwFMgU4BT4FRAVKBVAFVgVcBWIFaAVuBXQFegWABYYFjAWSBZgFngWkBaoFsAW2BbwFwgXIBc4F1AXaBeAF5gXsBfIF+AX+BgQGCgYQBhYGHAYiBigGLgY0BjoGQAZGBkwGUgZYBl4GZAZqBnAGdgZ8BoIGiAaOBpQGmgagBqYGrAayBrgGvgbEBsoG0AbWBtwG4gboBu4G9Ab6BwAHBgcMAAEBtAR2AAEBHQeMAAEA+Qh8AAEBawYfAAEA+QbOAAEB2AWfAAEA3waWAAEDIgSYAAEBXwXDAAECwwV/AAEDPAXpAAECPQTiAAECYQTlAAECDQYGAAEBnQUcAAEBHQZxAAEB5QQaAAEBrwWBAAECjgPVAAECjwPSAAECjgPTAAECmAPSAAEB7wZXAAEB+gbNAAECzAXbAAECNwbsAAEAdwVAAAECZgW9AAEBogVmAAECPAZEAAECOgSnAAECSQURAAECVQTpAAEBeQRtAAEBeQSPAAECRARGAAECTgPWAAEDEwT3AAECIwSOAAEDDwSaAAECTgU8AAEBZAX+AAEC7QWoAAECSwW0AAECYAXVAAECGgX5AAEBNAbIAAECGwRVAAEBPwWlAAEDSATbAAEBmAWoAAEDcAU2AAEDSwTNAAEBFwT6AAEBVgTIAAEC3wWPAAEDDQVnAAEB9QUvAAECBQT8AAEBtQZ5AAEBXgXjAAECYAXPAAECQQWxAAEBEAbGAAEBCQbdAAEB1gYFAAECYAXVAAEBGAa3AAEBGAa3AAEDeQP8AAECRAPuAAEBngcaAAECGgX5AAEB1gVrAAECGgX5AAEB1gVrAAEBQwUVAAEBhwSHAAECkwQAAAECwwJoAAEBJgSvAAEBWAQ0AAEBgQiAAAEBgQiAAAEBgQlBAAEBSwfBAAEBgQX/AAEBgQeAAAEBgQeAAAEBgQlBAAEBgQlBAAEBgQX/AAEBgQX/AAEBgQkBAAEBgQkBAAEBgQlBAAEBgQlBAAEBrwS5AAEBWQhhAAEA9gepAAEA+Qj7AAEA7widAAEBBAYLAAEBZwYyAAEBBAbiAAEBDgbdAAEBqgXeAAECSAUoAAEBIQahAAEBRgZBAAEA+AbVAAEAzQaAAAEDAATaAAEDQgS0AAEBPQTtAAEBVwSRAAEBNgYdAAEBqQZ/AAEC+gXZAAEC1AVhAAEAsAXKAAEBIAWFAAEDUAYQAAEDRgW/AAEA/AaUAAEBDgYSAAECXgVQAAECYQTiAAECCQU1AAECBwUsAAECPQTiAAECYQTkAAEBvwTiAAEB5wToAAECCQYpAAECDQYGAAEBjQYzAAEBjQYzAAEBagXDAAECawUnAAEBUwdBAAECHwZxAAEBzAR6AAEB/wPVAAEBqwWjAAEBoAVUAAEDAgRIAAECjgPTAAEDpwRYAAEDdgQLAAEDAgQ3AAECjwPSAAEDFAYEAAEDHwYmAAECzAOxAAECmAPSAAEDmQWFAAEDrAUuAAEDAAQ7AAECrQPSAAEEHgXxAAEEPAX6AAECDga9AAEB8wZMAAEA5wZBAAEA4AZMAAECGgbNAAECDQbNAAEA7wbNAAEBAAbIAAECDgb6AAECXgUrAAECDQWGAAEB1gTXAAECNQeUAAECPwZQAAEBlwY9AAEBsQXDAAEC2AXBAAECxQVmAAEA6gatAAEBegYlAAEBlQWiAAEBSgUcAAEA+wbbAAEBngYjAAEDAQb7AAECQwZgAAEBFAZNAAEA/gY/AAECMwUEAAECRQTMAAEBAgZMAAEBPgY+AAECfwULAAECQgSTAAECHwSQAAECMQR+AAEChAVbAAECYwP8AAEA2gXgAAEBUgWZAAEBjgVTAAECEwT8AAECDgW1AAEBzwVbAAEB5wUxAAEBUwTnAAECkwQAAAECsQMQAAEClwUqAAECigOpAAEBPgSzAAEBdAQhAAEEGQcAAAEBGQU5AAEBkwVZAAEC9Ae0AAEB5wfwAAEB5QXGAAEB1gLyAAECAAbOAAECOQUbAAECLAVOAAEBTgWpAAEA/gXJAAIACQCVALkAAADVANYAJQDZAN4AJwDgAOUALQFAAV4AMwFjAeYAUgH2Af4A1gIAAgAA3wIJAgoA4AABABQAkgC6ALsAvQC+AMAAwQDCAMMAxQDGANcCAQICAgMCBAIFAgYCBwIIABQAAABSAAAAWAAAAF4AAABkAAAAagAAAHAAAAB2AAAAfAAAAIIAAACIAAAAjgAAAJQAAACaAAAAoAAAAKYAAACsAAAAsgAAALgAAAC+AAAAxAABAwIHPQABAn0EgQABAsIE7gABAh0FIgABAlUE7QABAk0FPgABAscF0AABAeUGHQABAp8GkwABAucG2AABAucG2wABAvQG1gABAkkCXQABAjwCVwABAiUCwwABAlQDJwABAk4CmAABAk8DkAABAqwEawABArAD8QABAB4ABQAAAAYAFgAWABYAFgAWABYAAQCV/zz/PAABAAYApQCmANsBSQGgAaIAAQVaAAUAAAAEABIBZAK2BAgAOACW/zz/PACb/zz/PACc/4D/gACd/4D/gACe/4D/gACf/4D/gACj/4D/gACk/4D/gACl/9X/1QCm/9X/1QCn/4D/gACo/4D/gACp/4D/gACq/4D/gACr/4D/gACs/4D/gACw/4D/gACx/9X/1QCz/9X/1QC0/4D/gAC2/4D/gAC4/9X/1QDZ/4D/gADbAAAAAADd/yv/KwDe/xX/FQDk/9X/1QFA/4D/gAFCADUANQFG/43/jQFIAAAAAAFM/yv/KwFQ/xX/FQFdAEYARgGD/8v/ywGJ/4D/gAGN/4D/gAGR/4D/gAGV/4D/gAGZ/4D/gAGl/4D/gAGp/4D/gAGt/4D/gAGx/4D/gAG1/4D/gAG5/4D/gAG9/4D/gAHB/4D/gAHF/4D/gAHJ/4D/gAHN/yv/KwHR/4D/gAHV/4D/gAHZ/4D/gAHd/4D/gAHlAEYARgA4AJb/gP+AAJv/gP+AAJz/gP+AAJ3/gP+AAJ7/gP+AAJ//gP+AAKP/gP+AAKT/gP+AAKX/1f/VAKb/1f/VAKf/gP+AAKj/gP+AAKn/gP+AAKr/gP+AAKv/gP+AAKz/gP+AALD/gP+AALH/1f/VALP/1f/VALT/gP+AALb/gP+AALj/1f/VANn/gP+AANv/1f/LAN3/K/8rAN7/K/8rAOT/1f/VAUD/gP+AAUIANQA1AUb/gP+AAUj/1f/VAUz/K/8rAVD/K/8rAV0ARgBGAYMAAAAAAYn/gP+AAY3/gP+AAZH/gP+AAZX/gP+AAZn/gP+AAaX/gP+AAan/gP+AAa3/gP+AAbH/gP+AAbX/gP+AAbn/gP+AAb3/gP+AAcH/gP+AAcX/gP+AAcn/gP+AAc3/K/8rAdH/gP+AAdX/gP+AAdn/gP+AAd3/gP+AAeUARgBGADgAlv88/zwAm/88/zwAnP+A/4AAnf+A/4AAnv+A/4AAn/+A/4AAo/+A/4AApP+A/4AApf/V/9UApv/V/9UAp/+A/4AAqP+A/4AAqf+A/4AAqv+A/4AAq/+A/4AArP+A/4AAsP+A/4AAsf/V/9UAs//V/9UAtP+A/4AAtv+A/4AAuP/V/9UA2f+A/4AA2//V/9UA3f8r/ysA3v8V/xUA5P/V/9UBQP+A/4ABQgA1ADUBRv+A/4ABSP/V/9UBTP8r/ysBUP8V/xUBXQBGAEYBgwAAAAABif+A/4ABjf+A/4ABkf+A/4ABlf+A/4ABmf+A/4ABpf+A/4ABqf+A/4ABrf+A/4ABsf+A/4ABtf+A/4ABuf+A/4ABvf+A/4ABwf+A/4ABxf+A/4AByf+A/4ABzf8r/ysB0f+A/4AB1f+A/4AB2f+A/4AB3f+A/4AB5QBGAEYAOACW/4D/gACb/4D/gACc/4D/gACd/4D/gACe/4D/gACf/4D/gACj/4D/gACk/4D/gACl/9X/1QCm/9X/1QCn/4D/gACo/4D/gACp/4D/gACq/4D/gACr/4D/gACs/4D/gACw/4D/gACx/9X/1QCz/9X/1QC0/4D/gAC2/4D/gAC4/9X/1QDZ/4D/gADb/9X/1QDd/yv/KwDe/yv/KwDk/9X/1QFA/4D/gAFCADUANQFG/4D/gAFI/9X/1QFM/yv/KwFQ/yv/KwFdAEYARgGDAAAAAAGJ/4D/gAGN/4D/gAGR/4D/gAGV/4D/gAGZ/4D/gAGl/4D/gAGp/4D/gAGt/4D/gAGx/4D/gAG1/4D/gAG5/4D/gAG9/4D/gAHB/4D/gAHF/4D/gAHJ/4D/gAHN/yv/KwHR/4D/gAHV/4D/gAHZ/4D/gAHd/4D/gAHlAEYARgABAAQApQCmAaABogABAB4ABQAAAAYAFgAWABYAFgAWABYAAQC3/9X/1QABAAYApQCmANsBSQGgAaIAAQMGAAUAAAACAA4BigA/AJb/lf+VAJv/lf+VAJz/gP+AAJ3/gP+AAJ7/gP+AAJ//gP+AAKP/gP+AAKT/gP+AAKX/1f/VAKb/1f/VAKf/gP+AAKj/gP+AAKn/gP+AAKr/gP+AAKv/gP+AAKz/gP+AALD/gP+AALH/1f/VALL/gP+AALP/1f/VALT/gP+AALX/1f/VALb/gP+AALf/1f/VALj/1f/VANn/gP+AANsAAAAAAN3/YP9gAN7/YP9gAOT/1f/VAUIANQA1AUb/gP+AAUr/YP9gAUz/YP9gAU7/YP9gAVD/YP9gAV0ARgBGAYMAAAAAAYX/gP+AAYn/gP+AAYv/gP+AAY3/kf+RAZH/gP+AAZX/gP+AAZn/gP+AAaX/gP+AAan/gP+AAa3/gP+AAbH/gP+AAbX/gP+AAbn/gP+AAb3/gP+AAcH/gP+AAcX/gP+AAcn/gP+AAcv/gP+AAc3/YP9gAdH/gP+AAdX/gP+AAdn/gP+AAd3/gP+AAeUARgBGAe3/gP+AAD8Alv+V/5UAm/+V/5UAnP+A/4AAnf+A/4AAnv+A/4AAn/+A/4AAo/+A/4AApP+A/4AApf/V/9UApv/V/9UAp/+A/4AAqP+A/4AAqf+A/4AAqv+A/4AAq/+A/4AArP+A/4AAsP+A/4AAsf/V/9UAsv+A/4AAs//V/9UAtP+A/4AAtf/V/9UAtv+A/4AAt//V/9UAuP/V/9UA2f+A/4AA2//V/9UA3f9g/2AA3v9g/2AA5P/V/9UBQgA1ADUBRv+A/4ABSv9g/2ABTP9g/2ABTv9g/2ABUP9g/2ABXQBGAEYBg//L/8sBhf+A/4ABif+A/4ABi/+A/4ABjf+A/4ABkf+A/4ABlf+A/4ABmf+A/4ABpf+A/4ABqf+A/4ABrf+A/4ABsf+A/4ABtf+A/4ABuf+A/4ABvf+A/4ABwf+A/4ABxf+A/4AByf+A/4ABy/+A/4ABzf9g/2AB0f+A/4AB1f+A/4AB2f+A/4AB3f+A/4AB5QBGAEYB7f+A/4AAAQACANsBSQABA+oABAAAADMAcABwALoAwADmAOwBIgFMASIBXgFkAUwBegEiAbABIgHKAkwCXgJeAUwCuAMWALoDKAM6A2ADOgNyAygDhAMoAygDOgM6A5oDYAPIA8gDhAPIALoA5gDmAOYAcABwAMAAcADAA3IAEgAk/3EANwApADkAKQA6ACkAPAAUAET/rgBG/4UAR/+FAEj/hQBK/8MAUP/DAFH/wwBS/4UAU//DAFT/hQBV/8MAVv/DAFj/wwABAC0AuAAJACb/mgAq/5oAMv+aADT/mgA3/3EAOP/XADn/hQA6/4UAPP+FAAEAN/+uAA0ABf9xAAr/cQAm/9cAKv/XAC0BCgAy/9cANP/XADf/cQA5/64AOv+uADz/hQED/3EBB/9xAAoAD/+uACT/1wA3/8MAOf/sADr/7AA7/9cAPP/sAD3/7AEE/64BCP+uAAQAJv/XACr/1wAy/9cANP/XAAEALQB7AAUAD/+FACIAKQAk/9cBBP+FAQj/hQANAAX/XAAK/1wAJv/XACr/1wAy/9cANP/XADf/1wA4/+wAOf/XADr/1wA8/8MBA/9cAQf/XAAGAA/+9gAk/5oAO//XAD3/7AEE/vYBCP72ACAAD/+FABD/rgAiACkAJP9xACb/1wAq/9cAMv/XADT/1wA3ACkARP9cAEb/cQBH/3EASP9xAEr/cQBQ/5oAUf+aAFL/cQBT/5oAVP9xAFX/mgBW/4UAWP+aAFn/1wBa/9cAW//XAFz/1wBd/64A/v+uAP//rgEA/64BBP+FAQj/hQAEAA//1wAk/+wBBP/XAQj/1wAWAA//mgAiACkAJP+uACb/7AAq/+wAMv/sADT/7ABE/9cARv/XAEf/1wBI/9cASv/sAFD/7ABR/+wAUv/XAFP/7ABU/9cAVf/sAFb/7ABY/+wBBP+aAQj/mgAXAA//hQAiACkAJP+FACb/1wAq/9cAMv/XADT/1wBE/5oARv+aAEf/mgBI/5oASv/XAFD/wwBR/8MAUv+aAFP/wwBU/5oAVf/DAFb/rgBY/8MAXf/XAQT/hQEI/4UABAAm/+wAKv/sADL/7AA0/+wABAAF/+wACv/sAQP/7AEH/+wACQAF/+wACv/sAFn/1wBa/9cAW//XAFz/1wBd/+wBA//sAQf/7AAEAAUAKQAKACkBAwApAQcAKQAEAAUAewAKAHsBAwB7AQcAewAFAEb/1wBH/9cASP/XAFL/1wBU/9cACwAFAFIACgBSAET/1wBG/9cAR//XAEj/1wBK/+wAUv/XAFT/1wEDAFIBBwBSAAgABQBSAAoAUgAP/64AIgApAQMAUgEE/64BBwBSAQj/rgABADMABQAKAAsADwAQACQAJQAmACcAKAApAC4ALwAyADMANAA3ADgAOQA6ADsAPAA9AD4ARABFAEYASABJAEsATgBQAFEAUgBTAFUAVwBZAFoAWwBcAF4A/gD/AQABAgEDAQQBBgEIATsAAQAAAAoBhgHkABRERkxUAHphcmFiAIRhcm1uALpicmFpAMRjYW5zAM5jaGVyANhjeXJsAOJnZW9yAOxncmVrAPZoYW5pAQBoZWJyAQprYW5hARRsYW8gAR5sYXRuAShtYXRoAUBua28gAUpvZ2FtAVRydW5yAV50Zm5nAWh0aGFpAXIABAAAAAD//wAAABYAA0tVUiAAFlNORCAAJlVSRCAAJgAA//8ABQAAAAEAAgAEAAUAAP//AAUAAAABAAIABAAGAAQAAAAA//8AAAAEAAAAAP//AAAABAAAAAD//wAAAAQAAAAA//8AAAAEAAAAAP//AAAABAAAAAD//wAAAAQAAAAA//8AAAAEAAAAAP//AAAABAAAAAD//wAAAAQAAAAA//8AAAAEAAAAAP//AAAAEAACTU9MIAAQUk9NIAAQAAD//wABAAMABAAAAAD//wAAAAQAAAAA//8AAAAEAAAAAP//AAAABAAAAAD//wAAAAQAAAAA//8AAAAEAAAAAP//AAAAB2ZpbmEALGluaXQAMmxpZ2EAOGxpZ2EAQG1lZGkARnJsaWcATHJsaWcAVgAAAAEAAAAAAAEAAgAAAAIABgAHAAAAAQAIAAAAAQABAAAAAwADAAQABQAAAAIABAAFAAkAFAAcACQALAA0ADwARABMAFQAAQAJAAEASAABAAkAAQDKAAEACQABAUgABAABAAEBxgAEAAEAAQH6AAQACQABAoAABAAJAAECngAEAAEAAQLcAAQAAAABA4YAAgBoADEBdAF2AXgBegF8AYABggGGAYgBjAGQAZQBmAGcAZ4BoAGiAaQBqAGsAbABtAG4AbwBwAHEAcgBzAHQAdQB2AHcAeAB4gHkAfYB/AFBAUUBSQH5AUsBTwFTAVYBVAIJAVwCAAACAAUAlgCuAAAAsAC5ABkA1QDWACMA2QDhACUA4wDlAC4AAgBGACABfgGEAYoBjgGSAZYBmgGmAaoBrgGyAbYBugG+AcIBxgHKAc4B0gHWAdoB3gFaAeYB+AH+AUMBRwH7AU0BUQFeAAIACgCaAJoAAACcAJwAAQCeAKIAAgCnAK4ABwCwALYADwC4ALkAFgDVANYAGADZANoAGgDcAN4AHADkAOQAHwACAEYAIAF9AYMBiQGNAZEBlQGZAaUBqQGtAbEBtQG5Ab0BwQHFAckBzQHRAdUB2QHdAVkB5QH3Af0BQgFGAfoBTAFQAV0AAgAKAJoAmgAAAJwAnAABAJ4AogACAKcArgAHALAAtgAPALgAuQAWANUA1gAYANkA2gAaANwA3gAcAOQA5AAfAAEAMgADAAwAFgAgAAEABAIDAAIAwAABAAQCBgACAMAAAgAGAAwCBgACAL8CAwACALwAAQADALwAvwDAAAEAfgAGABIAHAAmADgASgBsAAEABAIBAAIAwAABAAQCAgACAMAAAgAGAAwCBwACAMMCBAACAMAAAgAGAAwCCAACAMMCBQACAMAABAAKABAAFgAcAgUAAgC+AgQAAgC9AgIAAgC7AgEAAgC6AAIABgAMAggAAgC+AgcAAgC9AAEABgC6ALsAvQC+AMAAwwABAB4AAgAKABQAAQAEAe0AAgGAAAEABAHuAAIBgAABAAIB0QHSAAEAPgACAAoAJAADAAgADgAUAesAAgF6AekAAgF2AecAAgF0AAMACAAOABQB7AACAXoB6gACAXYB6AACAXQAAQACAdEB0gABAKIABgASAFQAegCEAI4AmAAIABIAGAAeACQAKgAwADYAPAFwAAIAwQFuAAIAwAFsAAIAvwFqAAIAvgFoAAIAvQFnAAIAvAFlAAIAuwFjAAIAugAEAAoAFAAaACABYQAEAdEB0gHcAJkAAgDEAJcAAgDDAJYAAgDCAAEABADhAAIAwwABAAQAmAACAMMAAQAEAJoAAgDDAAEABAFUAAIAwwABAAYAAwCbALYAtwC5AdwAAQA2AAEACAAFAAwAFAAcACIAKAE/AAMASQBPAT4AAwBJAEwBOwACAEkBPQACAE8BPAACAEwAAQABAEkAAAABAAAACgDgAOgAUAA8GtwRmwAAAAAFnAAACc4AAA0LAAAAAAAACc4AAAAAAAAAAAAAAAAAAAnOAAAAAAAAAyUAAAnOAAAAvQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACXAAABYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMoAAAJcAAAAygAAAMoAAAJcAAAAAAAAAAAAAAJcAAAAygAAAMoAAAJcAAAAygAAAMoAAADKAAADPQAAAMoAAADKAAAE9gAA6cIAAACHAAAAAAAAAAAAKAAAAAAAAAAAAAAABAR9AZAABQAABTMFmQAAAR4FMwWZAAAD1wBmAhIAAAILBgMDCAQCAgSAACAPgAAAAAAAAAgAAAAAUGZFZADAACD//Qku+1AAAAkuBLAAAABBIAgAAAQ6BmYAAAAgABAAAAADAAAAAwAAABwAAQAAAAAC9AADAAEAAAAcAAQC2AAAALIAgAAGADIADQB+AL8CvALHAskC3QLzAwkDDwMjA4QGDAYVBhsGHwY6BlUGVwZaBnAGdAZ+BoYGmAahBqkGrwa6Br4GwQbKBswG1Qb5IA0gFSAeICIgJiAwIDMgOiA8IEQgcCB5IH8gpCCnIKwhBSETIRYhICEiISYhLiFeIgIiBiIPIhIiGiIeIisiSCJgImUkACXK+wT7Wft9+4v7lfuf+6X7rfvp+//9P/3y/fz+dP78/v///f//AAAADQAgAKACvALGAskC2ALzAwkDDwMjA4QGDAYVBhsGHwYhBkAGVwZaBmAGdAZ+BoYGmAahBqkGrwa6Br4GwAbKBswG1QbwIAAgEyAXICAgJiAvIDIgOSA8IEQgcCB0IH8goyCnIKshBSETIRYhICEiISYhLiFbIgIiBiIPIhEiGiIeIisiSCJgImQkACXK+wD7Vvt6+4r7jvue+6X7qvvo+/z9Pv3y/fz+cP52/v///P////X/4//C/cb9vf28/a79mf2E/X/9bP0M+oX6ffp4+nX6dPpv+m76bPpn+mT6W/pU+kP6O/o0+i/6Jfoi+iH6GfoY+hD59uDw4Ovg6uDp4Obg3uDd4Njg1+DQ4KXgouCd4HrgeOB14B3gEOAO4AXgBOAB3/rfzt8r3yjfIN8f3xjfFd8J3u3e1t7T3TnbcAY7BeoFygW+BbwFtAWvBasFcQVfBCEDbwNmAvMC8gLwAfQAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABgIKAAAAAAEAAAEAAAAAAAAAAAAAAAAAAAABAAIAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAADAAQABQAGAAcACAAJAAoACwAMAA0ADgAPABAAEQASABMAFAAVABYAFwAYABkAGgAbABwAHQAeAB8AIAAhACIAIwAkACUAJgAnACgAKQAqACsALAAtAC4ALwAwADEAMgAzADQANQA2ADcAOAA5ADoAOwA8AD0APgA/AEAAQQBCAEMARABFAEYARwBIAEkASgBLAEwATQBOAE8AUABRAFIAUwBUAFUAVgBXAFgAWQBaAFsAXABdAF4AXwBgAGEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABCQByAGQAZQBpAQsAeAAAAHAAawEmAHYAagE2AAAAAAEzAHMBNwE4AGcAdwEtATABLwAAATQAbAB8AAAAAAAAAIEAYwBuATIAAAE1AS4AbQB9AQwAYgAAAAAAAAAAAAAA/gD/AQYBBwECAQMAAAE6AAAAAAEUASEBEQESATwBPQEKAHkBBAEIAQ4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIMAigBxAIYAhwCIAHoAiwCJAIQAAAACAMEAAAQKBbYAAwAHAB9AHAADAwBdAAAAIksAAgIBXQABASMBTBERERAECBgrEyERITchESHBA0n8t2gCef2HBbb6SmgE5gACAMgAFQHcBaUACAAWAC1AKhINAgMCAUoAAwMCXwQBAgIiSwAAAAFfAAEBIwFMCwkQDgkWCxUUEgUIFis2NDYyFxYUBiITMxYHAwYjIicDNCcmM8hRcSonUXFBDGAJMAI2PgI5AQFjZnJRKClyUQWQA4/9CBcYAvYMDHsAAgCFA6YCsAW2AAMABwAkQCECAQAAAV0FAwQDAQEiAEwEBAAABAcEBwYFAAMAAxEGCBUrAQMjAyEDIwMBPyhpKQIrKWgpBbb98AIQ/fACEAACADMAAAT2BbYAGwAfAEdARAwKAggPEA0DBwAIB2YOBgIABQMCAQIAAWULAQkJIksEAQICIwJMAAAfHh0cABsAGxoZGBcWFRQTEREREREREREREQgdKwEDIRUhAyMTIQMjEyE1IRMhNSETMwMhEzMDIRUBIRMhA9VCARv+zVSJVP7RUohQ/voBH0T+6wErUotSATFUhlQBCPzlAS9C/tEDg/6sgf5SAa7+UgGugQFUfwG0/kwBtP5Mf/6sAVQAAAADAIP/iQQMBhIAIAAmAC0APkA7FAEEAysqJSQdHBoZDgoKAgQJAwIBAgNKAAQDAgMEAn4AAAEAhAACAAEAAgFnAAMDJANMERgVERQFCBkrARQGBxUjNSImJzUeATMRLgE1NDY3NTMVFhcHJicRHgIHNCYnETYBFBYXEQ4BBAzMt4Fw0kNT2VnNpcungbirNJWanZxKqlmA2f3dWm9jZgHBiLEX6N8jH5wlLwG4QayIg6gStrQFRYM7C/5OMl97ZUhZLP57HgMHTFwpAYMQXQAABQBo/+wGLQXLAAkAFQAhAC0AMQA9QDoABwAFAAcFaAAAAAIEAAJnAAEBA18KCQIDAypLAAQEBl8IAQYGKwZMLi4uMS4xEyQkJCQkJCIiCwgdKxMUFjMyERAjIgYFFAYjIiY1NDYzMhYBFBYzMjY1NCYjIgYFFAYjIiY1NDYzMhYJASMB8kpTpKRTSgHKmZSMm5WSkZwBpkpUVFBQVFRKAcuZlI6ZlZKOn/7+/NWTAysEAqqqAVQBUqiq5Onu3+Pm7vzbq6mnraulpavj6e7e4+brAyD6SgW2AAAAAAMAcf/sBdMFzQALABUANQBHQEQmGQMDAwAwLScPDgUBAwJKAAAAAl8AAgIqSwADAwRfBQEEBCNLBgEBAQRfBQEEBCMETA0MNDIvLisqIR8MFQ0VKAcIFSsBFBYXPgE1NCYjIgYTMjcBDgIVFBYlNDY3LgI1NDYzMhYVFAYHAT4BNzMCBwEjJw4BIyImAZ5IV4FlZ1ZZb5vxn/5Lb1wsm/65i7RVPSTEr6K6iJ0BlzhDF6hEiQEr5bl29JbX7QSTRX1YS39TTWFg+52aAahEWWZBdYn6gshmX2JqOZaop5VrtV3+eT6nY/7ilP7dsmpc1AAAAAABAIUDpgE/BbYAAwAZQBYAAAABXQIBAQEiAEwAAAADAAMRAwgVKwEDIwMBPyhpKQW2/fACEAAAAAEAUv68AiEFtgANABNAEAABAAGEAAAAIgBMFhMCCBYrExASNzMGAhUUEhcjJgJSm5KikJGUi6CTmgIxAQkBzq7B/jL08P42vaoBxgABAD3+vAIMBbYADQATQBAAAAEAhAABASIBTBYTAggWKwEQAgcjNhI1NAInMxYSAgybkqCLlJGQopOaAjH++f46qLwBy/D0Ac7Br/4xAAAAAAEAVgJ/BA4GFAAOACNAIA0MCwoJCAcGBQQDAgENAEcBAQAAJABMAAAADgAOAggUKwEDJRcFEwcLAScTJTcFAwKRKwGOGv6D+KywoLDy/ocdAYcrBhT+dW+2H/66XgFq/pZeAUYftm8BiwAAAAEAaADjBCkEwwALACZAIwAFAAIFVQQBAAMBAQIAAWUABQUCXQACBQJNEREREREQBggaKwEhFSERIxEhNSERMwKNAZz+ZIv+ZgGaiwMXiv5WAaqKAawAAAABAD/++AFtAO4ACAAfQBwCAQEAAAFVAgEBAQBdAAABAE0AAAAIAAgUAwgVKyUXBgIHIzYSNwFeDxpiNX0bQQ3uF2T+93JoATJcAAAAAQBUAdkCPwJxAAMAHkAbAAABAQBVAAAAAV0CAQEAAU0AAAADAAMRAwgVKxM1IRVUAesB2ZiYAAABAMgAFQHcASkACAATQBAAAAABXwABASMBTBQSAggWKzY0NjIXFhQGIshRcSonUXFmclEoKXJRAAEAFAAAAtsFtgADABlAFgIBAQEiSwAAACMATAAAAAMAAxEDCBUrCQEjAQLb/d+mAiEFtvpKBbYAAgBm/+wELQXNAAsAFwAfQBwAAwMBXwABASpLAAICAF8AAAArAEwkJCQiBAgYKwEQAiMiAhEQEjMyEgEQEjMyEhEQAiMiAgQt7/bs9u707vf84ZakppWVpqSWAt3+hf6KAX8BcgF+AXL+fv6S/sH+3QEnATsBOwEl/t8AAAEAvAAAAssFtgAKABtAGAgHBAMAAQFKAAEBIksAAAAjAEwYEAIIFishIxE0Nw4BBycBMwLLoggVNNRYAYOMBBKCdBUurHIBKwAAAAABAGQAAAQlBcsAGQAqQCcODQIDAQIBAAMCSgABAQJfAAICKksAAwMAXQAAACMATCYkKBAECBgrKQE1AT4CNTQmIyIGByc2MzIWFRQCBwEVIQQl/D8BgbBwOI5+W6NkWMruzuqc1v7AAvCPAYOymJBTdYk8T3Go07KL/vDQ/scIAAEAXv/sBBsFywAnADxAOSIhAgMEAwECAw4BAQINAQABBEoAAwACAQMCZwAEBAVfAAUFKksAAQEAXwAAACsATCUkISIlKQYIGisBFAYHFR4BFRQEISImJzUeATMgERAhIzUzMjY1NCYjIgYHJz4BMzIWA+6dkLCq/t7+9XTBW1/XYAF7/l6QkqvIk35gqm1UWuuC1ewEXoyyHggWtJLR4SMsni8xASkBCo+Xhmt6NEZwR1HDAAIAKwAABGoFvgAKABIAMUAuDgEEAwYBAAQCSgYFAgQCAQABBABmAAMDIksAAQEjAUwLCwsSCxIREhEREAcIGSsBIxEjESE1ATMRMyERNDcjBgcBBGrZn/05Araw2f6ICggwKv43AVD+sAFQkQPd/CkB5o+0YD/9dgAAAAABAIX/7AQdBbYAGgBEQEEZFAIDABMJAgIDCAEBAgNKBgEAAAMCAANnAAUFBF0ABAQiSwACAgFfAAEBKwFMAQAYFxYVEhANCwcFABoBGgcIFCsBMgQVFAAjIic1HgEzMjY1ECEiBycTIRUhAzYCLecBCf7f/veCRtBlsMP+iV+fVjcC1/23JXMDfeXH4/7+T6AtM6adATIdNwKsmf5JFwAAAgB1/+wELwXLABYAJAA+QDsFAQEABgECAQsBBAUDSgACAAUEAgVnAAEBAF8AAAAqSwYBBAQDXwADAysDTBgXHhwXJBgkJCQjIgcIGCsTEAAhMhcVJiMiAgMzNjMyFhUUAiMiAAUyNjU0JiMiDgEVFB4BdQFPAUhxQU1j6/gMDG7uxeP51OP+9gHrjp2SkVqWWVCTAnEBrwGrE48Z/tv+xqzuzOT++wFVyLOpkaZKgkZnsmgAAQBeAAAEKwW2AAYAJUAiBQEAAQFKAAAAAV0AAQEiSwMBAgIjAkwAAAAGAAYREQQIFishASE1IRUBAR0CXvzjA839qgUdmYX6zwAAAAMAaP/sBCkFywAWACIALgA2QDMpIBEGBAIDAUoFAQMDAF8EAQAAKksAAgIBXwABASsBTCQjAQAjLiQuGxkNCwAWARYGCBQrATIWFRQGBx4BFRQGIyImNTQlLgE1NDYDFBYzMjY1NCYnDgEBIgYVFBYXPgE1NCYCSMjqhpOylv7d6vwBMop463enl5WmnMKVhgE6fY52n493kQXLuqRssklVu3u22c28+4xOtXCfvfumeIaMemGXR0CbA2d4ZFyEQjyKXGV3AAAAAgBq/+wEJQXLABcAJQA+QDsKAQUEBQEBAgQBAAEDSgAFAAIBBQJnBgEEBANfAAMDKksAAQEAXwAAACsATBkYHx0YJRklJCUjIQcIGCsBECEiJzUWMzISEyMOASMiJjU0ADMyFhIBIgYVFBYzMj4BNTQuAQQl/Wh0RFBm8PULDDe2csLkAP/Qld94/hSPnJCTW5lYUpMDRvymFI8aASkBM1NX6NDkAQiZ/tsBMLikkKVKgEZpsmYAAAIAyAAVAdwD+QAIABEAHUAaAAAAAQIAAWcAAgIDXwADAyMDTBQTFBIECBgrEjQ2MhcWFAYiAjQ2MhcWFAYiyFFxKidRcVFRcSonUXEDNnJRKClyUf2BclEoKXJRAAAAAAIAP/74AYUEZAAIABIAJEAhBAEBAAABAGEAAwMCXwACAi0DTAAAEQ8MCgAIAAgUBQgVKyUXBgIHIzYSNwM0MzIVFAYjIiYBXg8aYjV9G0ENFXd7Qjk6Pe4XZP73cmgBMlwC74eHQUZGAAAAAAEAaADyBCkE2QAGAAazAwABMCslATUBFQkBBCn8PwPB/PIDDvIBpmIB35X+jf64AAIAdwHBBBkD4wADAAcAL0AsAAAEAQECAAFlAAIDAwJVAAICA10FAQMCA00EBAAABAcEBwYFAAMAAxEGCBUrEzUhFQE1IRV3A6L8XgOiA1qJif5niYkAAAABAGgA8gQpBNkABgAGswYDATArEwkBNQEVAWgDD/zxA8H8PwGJAUYBdZX+IWL+WgACABv/4wM5BcsAGwAmADpANw4BAAENAQIAAkoFAQIAAwACA34AAAABXwABASpLAAMDBF8ABAQrBEwAACUjHx0AGwAbJCkGCBYrATU0Njc+ATU0JiMiBgcnNjMyFhUUDgEHDgEdAQM0MzIWFRQGIyImASFIYohHg3tPlmE7vc6/1CdMfmVBsng6P0A5NEQBkzZ1l1RzdFJmbyUxh2O8q0lvY25Wcl8h/teIRkJARz8AAAIAef9GBrgFtAA1AD8ASkBHFAEJAjsHAgMJKAEFACkBBgUESggBAwEBAAUDAGcABQAGBQZjAAQEB18ABwciSwAJCQJfAAICJQlMPjwkJSMlJSUkJSMKCB0rARQOASMiJicjDgEjIiY1NBIzMhYXAxUUMzI2NTQCJCMiBAIVEAAhMjcVBiMgABEQEiQhMgQSARQzMhsBJiMiBga4WKBoVnYLCCiVZpap7MBErEUZhVtylP7vsd/+tq4BQgEv0uLA9P6V/m/WAYwBANcBT7f79sPPEg5IVYKTAtmO7IJoUVdizbDMAP8ZFv4qFrLXrLUBEJO5/qnh/s/+uFaFVAGPAWYBBAGW37X+s/6k/gE5AQUUtAAAAAIAAAAABRAFvAAHAA4AMUAuCwEEAgFKBgEEAAABBABmAAICIksFAwIBASMBTAgIAAAIDggOAAcABxEREQcIFyshAyEDIwEzCQEDJicGBwMEYLb9trSsAkKPAj/+ZaohIxYprAHR/i8FvPpEAmoBxVZ9YHP+OwAAAAMAyQAABL4FtgAOABcAIAA1QDIHAQUCAUoAAgYBBQQCBWUAAwMAXQAAACJLAAQEAV0AAQEjAUwYGBggGB8iJCEqIAcIGSsTISAEFRQGBxUEERQEIyETITI2NTQmKwEZASEyNjU0JiPJAZ0BIwEEkYsBTf737v4CqgEYtJ6wwPoBMbGzt7sFtq68gqkZCjn+28TcA0Rxhntt/ZH93YmSiIAAAAAAAQB9/+wEzwXLABYAN0A0FAEAAxUIAgEACQECAQNKBAEAAANfAAMDKksAAQECXwACAisCTAEAExEMCgcFABYBFgUIFCsBIgAREAAzMjcVBiMgABE0EiQzMhcHJgM78f7pAQ35mcSY3/69/qGpAT/Y5qxIpgUz/r/+6f7h/sc3lTkBiAFp4gFUuFSSTgACAMkAAAVYBbYACAARAB9AHAACAgFdAAEBIksAAwMAXQAAACMATCEkISIECBgrARAAKQERISAAAxAAISMRMyAABVj+d/6P/msBwAFVAXq0/uH+5ffPATABMgLp/pb+gQW2/ob+pwEeASL7cAErAAAAAQDJAAAD+AW2AAsAKUAmAAMABAUDBGUAAgIBXQABASJLAAUFAF0AAAAjAEwRERERERAGCBorKQERIRUhESEVIREhA/j80QMv/XsCXv2iAoUFtpf+KZb95gAAAAABAMkAAAP4BbYACQAjQCAAAwAEAAMEZQACAgFdAAEBIksAAAAjAEwREREREAUIGSshIxEhFSERIRUhAXOqAy/9ewJe/aIFtpf96ZcAAQB9/+wFPQXLABsAO0A4DgEDAg8BAAMZAQQFAgEBBARKAAAABQQABWUAAwMCXwACAipLAAQEAV8AAQErAUwSJCMlIxAGCBorASERDgEjIAARNBIkMzIXByYjIAAREAAhMjcRIQNMAfF08J7+tP6OtwFY5+rKQsa3/vX+1AEhARiYkf65Av79OSUmAYsBZOQBV7VWllT+wv7m/tj+ziMBwgAAAAABAMkAAAUfBbYACwAhQB4ABAABAAQBZQUBAwMiSwIBAAAjAEwRERERERAGCBorISMRIREjETMRIREzBR+q/P6qqgMCqgKw/VAFtv2SAm4AAAEAyQAAAXMFtgADABlAFgAAACJLAgEBASMBTAAAAAMAAxEDCBUrMxEzEcmqBbb6SgAAAAAB/2D+fwFoBbYADQAoQCUDAQECAgEAAQJKAAEDAQABAGMAAgIiAkwBAAoJBgQADQENBAgUKwMiJzUWMzI2NREzERQGDF42R01jZ6rA/n8bkRR4cQW2+li+0QAAAAEAyQAABOkFtgALACBAHQsIAwIEAAIBSgMBAgIiSwEBAAAjAEwSERMQBAgYKyEjAQcRIxEzEQEzAQTpyP3rmaqqApfJ/bQCxYj9wwW2/SsC1f2FAAEAyQAAA/gFtgAFAB9AHAAAACJLAAEBAl4DAQICIwJMAAAABQAFEREECBYrMxEzESEVyaoChQW2+uSaAAEAyQAABnEFtgATACdAJBEJAQMAAQFKAgEBASJLBQQDAwAAIwBMAAAAEwATERMRFQYIGCshASMWFREjESEBMwEzESMRNDcjAQNQ/hAIDp0BAAHPCAHT/qoOCP4MBRCa1PxeBbb7SgS2+koDrqK++vIAAAAAAQDJAAAFPwW2ABAAHUAaAgEAAgFKAwECAiJLAQEAACMATBYRFRAECBgrISMBIxYVESMRMwEzJgI3ETMFP8L84QgQncADHQgCDgKfBMvYtPzBBbb7OhsBJT8DRwACAH3/7AW+Bc0ACwAXAB9AHAADAwFfAAEBKksAAgIAXwAAACsATCQkJCIECBgrARAAISAAERAAISAAARASMzISERACIyICBb7+nf7E/r3+oQFgAUQBOwFi+3P98fP49/Lz/QLd/qH+bgGLAWgBZQGJ/nD+oP7X/s0BMgEqAScBMf7NAAACAMkAAARoBbYACQASACNAIAADAAABAwBlAAQEAl0AAgIiSwABASMBTCQhIREiBQgZKwEUBCEjESMRISABMzI2NTQmKwEEaP7R/uasqgF7AiT9C5niyr7JvgQM3u/9wQW2/RuSoZGOAAIAff6kBb4FzQAPABsAK0AoAwEBAwFKAAABAIQABAQCXwACAipLAAMDAV8AAQErAUwkJCQhFAUIGSsBEAIHASMBByAAERAAISAAARASMzISERACIyICBb7izgFc9/7jN/69/qEBYAFEATsBYvtz/fHz+Pfy8/0C3f7n/oxC/pYBSgIBiwFoAWUBif5w/qD+1/7NATIBKgEnATH+zQAAAAACAMkAAATPBbYADAAVADNAMAkBAwQBSgAEBgEDAAQDZQAFBQFdAAEBIksCAQAAIwBMAAAVEw8NAAwADBUhEQcIFysBESMRISAEFRAFASMBJTMyNjU0JisBAXOqAZEBDQEB/toBjcn+nv7P6bSoq73dAmD9oAW2zs/+3mb9bwJgko+PkYAAAAAAAQBq/+wEAgXLACQALkArGAEDAhkGAgEDBQEAAQNKAAMDAl8AAgIqSwABAQBfAAAAKwBMIyskIgQIGCsBFAQjICc1HgEzMjY1NC4BJy4BNTQ2MzIXByYjIgYVFB4BFx4BBAL+6PD+/Ixa1GiqrD2Pksyv/tHatzW1q4eYOIWJ5q0BhcHYQ6QmLIFzTGFSNEnIoanIUJRMdGdMYVExUrwAAAEAEgAABFoFtgAHABtAGAMBAQECXQACAiJLAAAAIwBMEREREAQIGCshIxEhNSEVIQKLqv4xBEj+MQUfl5cAAAABALr/7AUZBbYAEQAhQB4EAwIBASJLAAICAF8AAAArAEwAAAARABEjEyMFCBcrAREUACEgADURMxEUFjMyNjURBRn+0v74/vj+36rIwrnIBbb8Tvr+4gEg/AOu/Ea3xMW4A7gAAQAAAAAEwwW2AAoAG0AYCAEBAAFKAgEAACJLAAEBIwFMEREQAwgXKwEzASMBMwEWFzY3BAy3/fGo/fS0AVA6IiQ6Bbb6SgW2/E6jmqKhAAABABsAAAdMBbYAGQAhQB4VDgUDAAIBSgQDAgICIksBAQAAIwBMFhYRFxAFCBkrISMBLgEnBgcBIwEzExYXNjcBMwEWFzY3EzMFxaj+2RU0ARYw/uKo/nu05zAWGzUBBrQBEzAhEzXmtAPTQcYUhJ38MwW2/Hm+mrevA3n8f5vDjswDhQABAAgAAASWBbYACwAgQB0LCAUCBAACAUoDAQICIksBAQAAIwBMEhISEAQIGCshIwkBIwkBMwkBMwEElsH+d/5wtAHm/ju8AWsBbrX+OwKD/X0C/AK6/b0CQ/1MAAEAAAAABHsFtgAIABxAGQYDAgEAAUoCAQAAIksAAQEjAUwSEhEDCBcrCQEzAREjEQEzAj0Bhrj+GKz+GboC2wLb/IH9yQIvA4cAAAABAFIAAAQ/BbYACQApQCYHAQECAgEAAwJKAAEBAl0AAgIiSwADAwBdAAAAIwBMEhESEAQIGCspATUBITUhFQEhBD/8EwMI/RADv/z4Ax6FBJiZhftpAAAAAQCm/rwCbwW2AAcAHEAZAAMAAAMAYQACAgFdAAEBIgJMEREREAQIGCsBIREhFSERIQJv/jcByf7fASH+vAb6jfohAAABABcAAALdBbYAAwAZQBYCAQEBIksAAAAjAEwAAAADAAMRAwgVKxMBIwG6AiOm/eAFtvpKBbYAAAEAM/68AfwFtgAHABxAGQAAAAMAA2EAAQECXQACAiIBTBERERAECBgrFyERITUhESEzASH+3wHJ/je2Bd+N+QYAAAAAAQAxAicEIwXBAAYAJ7EGZERAHAUBAQABSgAAAQCDAwICAQF0AAAABgAGEREECBYrsQYARBMBMwEjCQExAbJjAd2Y/oz+sgInA5r8ZgLp/RcAAAAAAf/8/sUDmv9IAAMAILEGZERAFQABAAABVQABAQBdAAABAE0REAIIFiuxBgBEASE1IQOa/GIDnv7FgwAAAQGJBNkDEgYhAAkAILEGZERAFQkEAgABAUoAAQABgwAAAHQUEAIIFiuxBgBEASMuASc1Mx4BFwMSbkGyKMsgciwE2TTAPxVFtTUAAAIAXv/sA80EWgAZACQARkBDEgECAxEBAQIBAQUGA0oAAQAGBQEGZQACAgNfAAMDLUsIAQUFAF8HBAIAACsATBsaAAAgHhokGyQAGQAZJCMjJAkIGCshJyMOASMiJjUQJTc1NCYjIgcnPgEzMhYVESUyNj0BBw4BFRQWA1IhCFKjeqO5AhO6b3qJrTNRwWHEvf4Om7Gmxq9tnGdJqJsBTBAGRIF7VH8sMq7A/RR1qpljBwdtc1peAAACALD/7AR1BhQAEwAfAD5AOxEJAgUEAUoAAwMkSwcBBAQAXwYBAAAtSwAFBQFfAgEBASsBTBUUAQAbGRQfFR8ODQwLBwUAEwETCAgUKwEyEhEQAiMiJicjByMRMxEUBzM2FyIGFRQWMzI2NTQmAq7Y7/HWa7E8DCN3pggIdMyqlpqqmZaWBFr+2f7y/vL+1U9SjQYU/oZ/ZaSLw+fnx9/R1tIAAAEAc//sA4sEXAAWADdANAkBAgEUCgIDAhUBAAMDSgACAgFfAAEBLUsAAwMAXwQBAAArAEwBABMRDgwHBQAWARYFCBQrBSIAERAAMzIWFwcuASMgERQWMzI3FQYCZu7++wEJ9U+eLTM3gjL+sqOgiZBuFAElAQwBEwEsIheNFh3+VsrYO5M5AAACAHP/7AQ3BhQAEgAfADhANQ0BBQELAQQFAkoAAgIkSwAFBQFfAAEBLUsGAQQEAF8DAQAAKwBMFBMbGRMfFB8RFSQiBwgYKyUjBiMiAhEQEjMyFzMvAREzESMlMjY9ATQmIyIGFRQWA5oJc+XX7/DW33cNBwSmh/6eqpmbqpKbmpOnASYBDwEPASyiT00Bvvnsd7nOI+nH48/S1gACAHP/7AQSBFwAEwAaAENAQBABAwIRAQADAkoABQACAwUCZQcBBAQBXwABAS1LAAMDAF8GAQAAKwBMFRQBABgXFBoVGg8NCwoHBQATARMICBQrBSIAERAAMzISHQEhHgEzMjcVDgEDIgYHITQmAn/z/ucBBdzO8P0NBbmosa1YnZyEnQ4CPYwUASgBBwEJATj+8d5pwchKlCYhA+WsmJ2nAAAAAAEAHQAAAw4GHwAUADZAMwwBBAMNBwIFBAYBAAUDSgAEBANfAAMDJEsCAQAABV0ABQUlSwABASMBTBMjJBEREAYIGisBIREjESM1NzUQITIXByYjIgYdASECnv7ppsTEAWFXdStgRF5aARcDx/w5A8dLPD0BlCOFH32KRwADACf+FAQxBFwAKgA3AEEAUkBPAgECBwgiCgIABxwBBgEDSgAHAAABBwBnAAgIA18JBAIDAy1LAAEBBl0ABgYjSwAFBQJfAAICJwJMAABAPjw6NjMvLQAqACopJyQ1JwoIFysBFQceARUUBiMiJwYVFBY7ATIWFRQEISImNTQ2Ny4BNTQ2Ny4BNTQ2MzIXARQWMzI2NTQmKwEiBhMUFjMyNTQjIgYEMcscLNzAMStqSlrCsr/+3P7o1+mAdCo5QEVVa9jGVkX+EZaM0clumMdxflqCdPP2dX4ESGkYI3FHocAIOFUtK5aPtr+gkmSSGhNQNTxaKiOobLTDFPsAWVx9a1lFbAM8c3bs934AAQCwAAAERAYUABYALUAqDgEBAAFKAAICJEsAAAADXwADAy1LBQQCAQEjAUwAAAAWABYmERMjBggYKyERNCYjIgYVESMRMxEUBzM+ATMyFhURA556gq2fpqYICjG1dMnJAsWGhLzW/cMGFP4pVThPW7/Q/TUAAAAAAgCiAAABZgXfAAMADwAfQBwAAwMCXwACAipLAAEBJUsAAAAjAEwkIxEQBAgYKyEjETMDNDYzMhYVFAYjIiYBVqamtDgqKDo6KCo4BEgBKTk1Njg4NzcAAAL/kf4UAWYF3wAMABgAOUA2AwEBAgIBAAECSgAEBANfAAMDKksAAgIlSwABAQBfBQEAACcATAEAFxURDwoJBgQADAEMBggUKxMiJzUWMzI2NREzERADNDYzMhYVFAYjIiYrXztFQ05JprQ4Kig6OigqOP4UGYcUVVcE/PsQ/rwHXTk1Njg4NzcAAAAAAQCwAAAEHQYUABAAJEAhEAkIBQQBAAFKAAMDJEsAAAAlSwIBAQEjAUwRExITBAgYKwE2NwEzCQEjAQcRIxEzERQHAVQrWAFixf5EAdvJ/n19pKQIAjE9YwF3/i39iwIGbP5mBhT8xzdzAAAAAQCwAAABVgYUAAMAE0AQAAEBJEsAAAAjAEwREAIIFishIxEzAVampgYUAAABALAAAAbLBFwAIwAwQC0bFQIBAAFKAgEAAARfBgUCBAQlSwgHAwMBASMBTAAAACMAIyQkERMjEyMJCBsrIRE0JiMiBhURIxE0JiMiBhURIxEzFzM+ATMgFzM+ATMyFhURBiVwdpuUpnB3nJGmhxsIL6tqAQFPCDG6d7q5AsmDg7K5/ZwCyYODu9X9wQRIllBaulZkv9L9NQAAAAABALAAAAREBFwAFAApQCYMAQEAAUoAAAACXwMBAgIlSwUEAgEBIwFMAAAAFAAUJBETIwYIGCshETQmIyIGFREjETMXMz4BMzIWFREDnnqCrKCmhxsIM7hxxsgCxYaEutb9wQRIllFZv9L9NQACAHP/7ARiBFwADAAYAB9AHAADAwFfAAEBLUsAAgIAXwAAACsATCQkJSIECBgrARAAIyImAjUQADMyAAEUFjMyNjU0JiMiBgRi/vLuk+R8AQzu5gEP/L2oo6OpqaWjpgIl/vT+04oBAq0BDAEr/s7++9Lc29PR2dYAAAAAAgCw/hQEdQRcABQAIQA+QDsLAwIFBAFKBwEEBAJfAwECAiVLAAUFAF8GAQAAK0sAAQEnAUwWFQEAHRsVIRYhEA4KCQgHABQBFAgIFCsFIiYnIxYVESMRMxczPgEzMhIREAIDIgYHFRQWMzI2NTQmAq5rsTwMDKaHFwhAqm7a7fHuqJYCmqqOoaEUT1JgVv49BjSWWlD+1v7z/vL+1QPjussl58fmys3bAAAAAAIAc/4UBDcEXAAMAB8APkA7HRUCAAEBSgABAQNfBAEDAy1LBgEAAAJfBwECAitLAAUFJwVMDg0BABoZGBcUEg0fDh8IBgAMAQwICBQrJTI2NzU0JiMiBhUUFhciAhEQEjMyFzM3MxEjETQ3IwYCTqaYBZypkpuZfdTu8NbheQkYg6YLDXN3stMl5srjz8/ZiwEqAQsBDQEuqpb5zAHVZEanAAAAAQCwAAADJwRcABAAL0AsAgEBAA0DAgIBAkoAAQEAXwMEAgAALUsAAgIjAkwBAAwLCgkGBAAQARAFCBQrATIXByYjIgYVESMRMxczPgECpEk6F0Q0hb2miRMIPawEXAyaD9ih/bQESMtrdAAAAQBq/+wDcwRcACQALkArGAEDAhkGAgEDBQEAAQNKAAMDAl8AAgItSwABAQBfAAAAKwBMIyskIgQIGCsBFAYjIic1HgEzMjY1NCYnLgI1NDYzMhcHJiMiBhUUHgEXHgEDc+TO2npPtVSCjG+hmYE/2r6xqTulhnZ4LWSOw4kBK5mmRZooLlNVQFs+OVVsS4abSIdESkEsPjg1R5AAAQAf/+wCqAVGABYAQEA9DAECBAMBAAIEAQEAA0oAAwQDgwUBAgIEXQAEBCVLBgEAAAFgAAEBKwFMAQATEhEQDw4LCggGABYBFgcIFCslMjY3FQ4BIyAZASM1PwEzFSEVIREUFgISLFIYG2kq/sKdnUZgAT7+wl51DQd/DREBTwKMUEXq/oH9e2NqAAABAKT/7AQ5BEgAFAApQCYMAQABAUoFBAIBASVLAAAAAl8DAQICIwJMAAAAFAAUJBETIwYIGCsBERQWMzI2NREzESMnIw4BIyImNREBTHqCrJ+miRgJM7V0yMcESP05hoS81QJA+7iTUVa+0QLNAAAAAQAAAAAEAgRIAAsAIUAeBQECAAFKAQEAACVLAwECAiMCTAAAAAsACxcRBAgWKyEBMxMWFzM2EhMzAQGg/mCy7FAOCAt1zLL+YARI/XbkRDUBTQIw+7gAAAEAFwAABiMESAAcACdAJBYNAwMAAQFKAwICAQElSwUEAgAAIwBMAAAAHAAcFxgRFwYIGCshAyYnIwYHAyMBMxoBFzM+ATcTMxMWFzM+ARMzAQQvyRM0CCgez8D+1a5qbwgICzESybTEOBQIBCO/rP7RAoM70a9f/X8ESP5j/lBLObU1AnX9i6x1JJYC3Pu4AAEAJwAABAgESAALAB9AHAkGAwMCAAFKAQEAACVLAwECAiMCTBISEhEECBgrCQEzCQEzCQEjCQEjAbj+g70BIQEgu/6DAZG8/s3+yrwCMQIX/lwBpP3p/c8BvP5EAAAAAAEAAv4UBAYESAAVACdAJBUQBAMDAA8BAgMCSgEBAAAlSwADAwJfAAICJwJMIyMXEAQIGCsTMxMWFzM+ARMzAQ4BIyInNRYzMj8BArLwTxMIDVPmsv4pRruITEo3RKtJPQRI/Y/WXzP3Anz7ILmbEYUMwJwAAQBSAAADbQRIAAkAKkAnAgEAAwFKBwEBAUkAAQECXQACAiVLAAMDAF0AAAAjAEwSERIQBAgYKykBNQEhNSEVASEDbfzlAlb9zwLn/bICXXEDVoGB/LoAAAEAPf68AsEFtgAcACxAKRkBAgMBSgADAAIAAwJnAAAAAQABYwAFBQRfAAQEIgVMERURFRESBggaKyUUFhcVLgE1ETQmIzU+ATURNDYzFQYVERQHFRYVAdt1cb7QfniCdNi25t/fDGZcAowCqpoBL2hZjQJcYAEym6yLBsH+2dcnDCfXAAEB7v4QAnsGFAADABNAEAAAACRLAAEBJwFMERACCBYrATMRIwHujY0GFPf8AAAAAAEASP68AssFtgAdACZAIwACAAMFAgNnAAUABAUEYwAAAAFfAAEBIgBMERURFREUBggaKwEmNRE0JzUyFhURFBYXFSIGFREUBgc1PgE1ETQ2NwIK3+O403aCen7Nvm90bnECPyfXASfBBouumf7OYVsCjVlo/tGZqwKMAlxmASlyeBQAAAEAaAJQBCkDVAAXAEWxBmREQDoEAQIBEAEDAAJKDwEBSAMBA0cAAgADAlcAAQQBAAMBAGcAAgIDXwADAgNPAQATEQ0LBwUAFwEXBQgUK7EGAEQBIgYHNTYzMhYXHgEzMjY3FQYjIiYnLgEBUjV/NmSQRHFZQmIvNoA2Zo5IfkhLWgLJQzaXbRwmHBtAOZZuISAgGAACAJj+iwGJBF4AAwAOABxAGQAAAAEAAWEAAgIDXwADAy0CTCQiERAECBgrEzMTIxMUIyImNTQ2MzIW22kzz+F5PDw/OTNGAqz73wVMh0dAP0hAAAABAL7/7APbBcsAGwA4QDUQCgIEAxsRAgUEBQACAAUDSgADAAQFAwRoAAUAAAEFAGcAAgIiSwABASMBTCQkERcREQYIGislBgcVIzUmAjUQJTUzFR4BFwcmIyIGFRQWMzI3A8tpk4XLwQGMh0uOMTGFbayin6eNjvA2BsjOIAER+gH8PqykAyEXjDPT2dTLOwABAD8AAAREBckAHQBIQEUCAQEAAwECARQBBQQDSgcBAgYBAwQCA2UAAQEAXwgBAAAqSwAEBAVdAAUFIwVMAQAaGRgXExIREAwLCgkGBAAdAR0JCBQrATIXByYjIgYVESEVIRUUBgchFSE1Nj0BIzUzETQ2Aqq+qj2aj3t9Aab+WkFKAxv7+83GxuAFyVSFTXyM/tl/3WSILJqNL/TffwE8ss0AAAIAewEGBBcEoAAbACcAPUA6CwkFAwQDABoQDAIEAgMZFxMRBAECA0oKBAIASBgSAgFHAAIAAQIBYwADAwBfAAAALQNMJCgsJgQIGCsTNDcnNxc2MzIXNxcHFhUUBxcHJwYjIicHJzcmNxQWMzI2NTQmIyIGuEqHXodogn9miV+GSkqDXIlmf4Zkh1yFSoGddHSeoHJ0nQLTemuMXIVJSYVcinF2g2eHXIVHSYVciGt8cKCfcXKipAABAB8AAARxBbYAFgAzQDAJAQEIAQIDAQJmBwEDBgEEBQMEZQoBAAAiSwAFBSMFTBYVFBMRERERERERERELCB0rCQEzASEVIRUhFSERIxEhNSE1ITUhATMCSAF7rv5gAQb+wwE9/sOk/sQBPP7EAQD+ZbIC3wLX/P5/qn/+9AEMf6p/AwIAAAAAAgHu/hACewYUAAMABwAfQBwAAQEAXQAAACRLAAICA10AAwMnA0wREREQBAgYKwEzESMRMxEjAe6NjY2NBhT8+P4N/PcAAAAAAgB7//gDlgYdADEAPQAyQC8MAQEAOzYkHA0DBgMBIwECAwNKAAEBAF8AAAAkSwADAwJfAAICIwJMJC8lKAQIGCsTNDY3LgE1NDYzMhYXBy4BIyIGFRQWFx4BFRQGBxYVFAYjIic1HgEzMjY1NC4BJy4CNxQWHwE2NTQmJw4Bi1ZOSlTPxV6fYTVih0x0dHuaupZSSpnq1NqATsJSho0wbHOOhkKShKcxiZO5RFUDKVaJJShvVXmLHSeDJxs7QDxUN0SXa1qNKVGSjJlBlCUtTEcuOjorNFpyYk1pPRNQb1NwORNkAAAAAAIBNQUOA2gF0wALABcAJbEGZERAGgIBAAEBAFcCAQAAAV8DAQEAAU8kJCQiBAgYK7EGAEQBNDYzMhYVFAYjIiYlNDYzMhYVFAYjIiYBNTUlJjc3JiU1AX01JSU3NyUlNQVxNC4uNDIxMTI0Li40MjExAAAAAwBk/+wGRAXLABYAJgA2AFqxBmREQE8UAQADFQgCAQAJAQIBA0oABAAHAwQHZwADCAEAAQMAZwABAAIGAQJnAAYFBQZXAAYGBV8ABQYFTwEANDIsKiQiHBoTEQ0LBwUAFgEWCQgUK7EGAEQBIgYVFBYzMjcVDgEjIiY1NDYzMhcHJgE0EiQzMgQSFRQCBCMiJAI3FBIEMzIkEjU0AiQjIgQCA319h3+DVn0wZUbC0N2/gHY6bPyXyAFeysgBXsrC/qLQz/6iw2muAS2srgEqr67+17Cu/tavBCOumqiiLXwUHPHY0fY8djP+uMgBXsrI/qLKxf6m0M8BWsat/tOtrgEpsK4BKq+u/tcAAAIARgMUAnEFxwAWAB8APkA7EAECAw8BAQIBAQAFA0oAAQAGBQEGZwAFBwQCAAUAYwACAgNfAAMDOgJMAAAeHBoYABYAFiMiJCIICRgrAScGIyImNTQ2PwE1NCMiByc2MzIWFRElFDMyPQEHDgECFBhcjF9vmqV1lGRoK3KFgon+UHDJYnBnAyFUYWNmZmkGBCeFM2A4aXn+PLxktDEEBDkAAAAAAgCaAAIEhQPyAAsAFwAkQCECAQAAAV0FAwQDAQEjAUwMDAAADBcMFxEQAAsACxQGCBUrJQA1NAEzBwAVFAEXIQA1NAEzBwAVFAEXAen+sQFPuxz+4wEdHAEl/rMBTbwd/uQBHB0CAc4qKgHOKv5mNTX+ZykBzSspAc8q/mc2Nf5oKgAAAQBoAQgEKQMXAAUAJUAiAAABAIQDAQIBAQJVAwECAgFdAAECAU0AAAAFAAUREQQIFisBESMRITUEKYn8yAMX/fEBhYoAAAD//wBUAdkCPwJxEgYAEAAAAAQAZP/sBkQFywAIABYAJgA2AFCxBmREQEUMAQMAAUoEAQIDCAMCCH4ABgAJBQYJZwAFAAEABQFnAAAAAwIAA2UACAcHCFcACAgHXwAHCAdPNDImJiUhEREVJCAKCB0rsQYARAEzMjY1NCYrAQUUBgcTIwMjESMRITIWATQSJDMyBBIVFAIEIyIkAjcUEgQzMiQSNTQCJCMiBAIC02xQYVZdagGyVU3uqM+HlAEFppv738gBXsrIAV7Kwv6i0M/+osNprgEtrK4BKq+u/tewrv7WrwL6U0BLQYhQex7+dQFi/p4De4L+xcgBXsrI/qLKxf6m0M8BWsat/tOtrgEpsK4BKq+u/tcAAAH/+gYUBAYGkwADACCxBmREQBUAAQAAAVUAAQEAXQAAAQBNERACCBYrsQYARAEhNSEEBvv0BAwGFH8AAAIAfwNcAu4FywAMABgAKrEGZERAHwAAAAMCAANnAAIBAQJXAAICAV8AAQIBTyQkJSIECBgrsQYARBM0NjMyFhUUDgEjIiY3FBYzMjY1NCYjIgZ/tYKCtlKSVIK1c3VRUHNxUlNzBJOCtrWDVI9UtINScnFTVHFy//8AaAABBCkEwxImAA4AABEHATEAAP10AAmxAQG4/XSwMysAAAEAMQJKAo0FyQAYAC5AKw0BAwECAQADAkoOAQEBSQABAQJfAAICOksAAwMAXQAAADcATBYkKBAECRgrASE1Nz4CNTQmIyIGByc2MzIWFRQGDwEhAo39pOxZUiFQPzRiRUKDmISTWZOuAbgCSmjmVmFMNkRFJjJYb4JwUJeKpQAAAQAhAjkCjQXJACMAP0A8HgEEBR0BAwQDAQIDCwEBAgoBAAEFSgADAAIBAwJnAAQEBV8ABQU6SwABAQBfAAAAOwBMJSQhIiMnBgkaKwEUBgcWFRQGIyInNRYzMjU0KwE1MzI2NTQmIyIGByc+ATMyFgJzUkSwuKiYdJN70+d1d2djUENCcDhFP4xeiJ0E51BnFy+igI84e0SikWtPRD1EKyNaLTZ3AAAAAQGJBNkDEgYhAAkAILEGZERAFQUAAgEAAUoAAAEAgwABAXQUEwIIFiuxBgBEAT4BNzMVDgEHIwGJMG8gyiyuQG8E8j6wQRVBvjQAAAEAsP4UBEQESAAWAC1AKgoBAAEPAQIAAkoFAQEBJUsAAAACXwMBAgIjSwAEBCcETBEVIxETIQYIGisBEDMyNjURMxEjJyMGIyInIxYVESMRMwFW/qufpogaCm/lllgKCqamAX3++r3UAkD7uJOnXFSg/sAGNAAAAAEAcf78BGAGFAAPAClAJgYBAwEBSgADAQABAwB+AgEAAIIAAQEEXQAEBCQBTCQiEREQBQgZKwEjESMRIxEGIyImNRA2MyEEYHLVcz5U2Mva6AIt/vwGsPlQAzMS+vsBBP4AAAABAJgCTAGJA1oACwAYQBUAAAEBAFcAAAABXwABAAFPJCICCBYrEzQ2MzIWFRQGIyImmD44OkFCOTNDAtNCRUVCQUY/AAEAJf4UAbQAAAASADKxBmREQCcRDgYDAQIFAQABAkoAAgECgwABAAABVwABAQBgAAABAFAWIyIDCBcrsQYARAEUBiMiJzUWMzI2NTQmJzczBxYBtJmWMy0tO09RT21Ybje0/t9haglqCCg2KzURsnMnAAAAAQBMAkoB4QW2AAoAG0AYCgkGAwEAAUoAAAA2SwABATcBTBEQAgkWKwEzESMRNDcOAQcnAVKPhQYWNodDBbb8lAJDW1oWLV9gAAAAAAIAQgMUAr4FxwALABcAHEAZAAIAAAIAYwADAwFfAAEBOgNMJCQkIgQJGCsBFAYjIiY1NDYzMhYFFBYzMjY1NCYjIgYCvquWkqmol5il/f5baGlcXGlnXARvpLe6oaO1tqJ6enp6e3Z2AAAAAAIAnwACBIsD8gAMABgAF0AUAwEBAQBdAgEAACMATBYUFiAECBgrJTAjNwA1NAEnMwAVFAEjNwA1NAEnMwAVFAM7ux0BHP7kHbsBT/zRvB0BHP7kHbwBTQIpAZk1NQGaKv4yKir+MioBmDU2AZkq/jEpKwD//wBLAAAF0QW2ECcBFAKDAAAQJgB7/wARBwEWAx39twAJsQICuP23sDMrAP//AC4AAAXbBbYQJwEUAj8AABAmAHviABEHAHQDTv23AAmxAgG4/bewMysA//8AGgAABiEFyRAmAHX5ABAnARQC3wAAEQcBFgNt/bcACbECArj9t7AzKwAAAgAz/ncDVAReAB0AKAA3QDQOAQACDwEBAAJKBQECAwADAgB+AAAAAQABZAADAwRfAAQELQNMAAAnJSEfAB0AHSQqBggWKwEVFAYHDgIVFBYzMjY3FwYjIiY1ND4CNz4BPQETFCMiJjU0NjMyFgJOS2F5PRmEelCWYjvFxr7YI0BZNmVBtHk7PkI3M0YCrDN6lFRqS004ZHEmMIdguqpGaVlSL1h0XR8BK4dFQkBHQP//ABkDwQFEBbYSBgEDAAAAAQEMBNkDrgYhAA4AI7EGZERAGAsHAAMBAAFKAAABAIMCAQEBdBQUEwMIFyuxBgBEAT4BNzMeARcVIyYnBgcjAQx/ZhemFm19d1iFiFNzBPCIgCkqhYIXN4OGNAABAQwE2QOuBiEADgAjsQZkREAYDgcDAwIAAUoBAQACAIMAAgJ0FBQQAwgXK7EGAEQBMxYXNjczFQcGByMuAScBDHNyaYJbd0KQLqYXZn8GIUpzgjsZRJRXKX6IAAEBLQTZA4UFYgADACCxBmREQBUAAAEBAFUAAAABXQABAAFNERACCBYrsQYARAEhFSEBLQJY/agFYokAAAEBJQTZA5EF5QAOADGxBmREQCYDAQECAYMAAgAAAlcAAgIAXwQBAAIATwEADAsJBwQDAA4BDgUIFCuxBgBEASImJzMeAjMyNjczDgECVoycCWgGKUlVZWAKaAqnBNmJgzE4GkBDfo4AAQCiBQIBZgXfAAsAILEGZERAFQAAAQEAVwAAAAFfAAEAAU8kIgIIFiuxBgBEEzQ2MzIWFRQGIyImojgqKDo6KCo4BXE5NTY4ODc3AAIBbwTZAy0GhQALABcAKrEGZERAHwABAAIDAQJnAAMAAANXAAMDAF8AAAMATyQkJCIECBgrsQYARAEUBiMiJjU0NjMyFgc0JiMiBhUUFjMyNgMte2ZleHlkZXxsQjMzQjw5NEEFsmJ3dWJic3deOD09ODg9PQAAAAEAJf5CAXEAAAAPADCxBmREQCUEAQACBQEBAAJKAAIAAoMAAAEBAFcAAAABYAABAAFQFCMhAwgXK7EGAEQXFDMyNxUGIyI1NDY3Mw4Bsl4qN0E8z1ZIeERF7l4NbRK8Roc1Qm0AAAAAAQEIBNkD8AXdABcAObEGZERALgAEAQAEVwUBAwABAAMBZwAEBABfAgYCAAQATwEAFRQSEA0LCQgGBAAXARcHCBQrsQYARAEiLgIjIgYHIz4BMzIeAjMyNjczDgEDFCtST0kiMjMOYg1zWy5WTkggMTAPYw1xBNslLSU8PXmJJS0lOz55iQAAAAIA5wTZA7YGIQAJABMAJrEGZERAGw8KBQAEAQABSgIBAAEAgwMBAQF0FBQUEwQIGCuxBgBEEz4BNzMVDgEHIyU+ATczFQ4BByPnJG4fuiWrOmEBZTFlGrolqzpgBPIwukUVP8QwGUSxOhU/xDAAAAACAHX91QI1/4MACwAXACqxBmREQB8AAQACAwECZwADAAADVwADAwBfAAADAE8kJCQiBAgYK7EGAEQBFAYjIiY1NDYzMhYHNCYjIgYVFBYzMjYCNX1mZXh4ZWV+bkIzM0I8OTVA/q5heHViYnV2YTk8PDk4PT0AAAAB/QgEuP5zBo8AEQAxsQZkREAmDgEBAg0FAgABAkoAAAEAhAACAQECVwACAgFfAAECAU8jJhMDCBcrsQYARAEUDwEjJz4BNTQmIyIHNTYzIP5zpgppDFZOQ0k+ICZFAQAF14wicbAOMisrKQZkCgAAAvvlBNn+tAYhAAkAEwAmsQZkREAbEw4JBAQAAQFKAwEBAAGDAgEAAHQUFBQQBAgYK7EGAEQBIy4BJzUzHgEXBSMuASc1Mx4BF/60YDSxJbocYzH+nGA4riW7HGMxBNkqyj8VPa5EGSzIPxU9rkQAAAH9O/6g/gL/fQALACCxBmREQBUAAAEBAFcAAAABXwABAAFPJCICCBYrsQYARAU0NjMyFhUUBiMiJv07OyooOjooKjvyOTY2OTc3NwABAfwE2QMQBnMACQAnsQZkREAcBQACAQABSgAAAQEAVQAAAAFdAAEAAU0UEwIIFiuxBgBEAT4BNzMVDgEHIwH8GzUMuBJtMWQE9kjjUhdK7UwAAAABALf/+gIvAowAEQAGswoEATArARceAQYnJjcSJTYXFhcWBgcGAWAaah5jR6ERFgEPIwsGAgtDGH4BLQUSvGAGDsUBAKMVCgUCDTMaiQAAAAIBbwfhBKkK5gAIABUAN7EGZERALA8BAAMBSgADAAODAgEAAQEAVwIBAAABXgQBAQABTgoJDg0MCwkVChUgBQcVK7EGAEQBMzI3NicmBwYDISczETMREhcWFxYGAqRlw0UjCAhTc4f+zTWJZvjNVRQc0QhGTiY9SAoN/rpkAp/9lAFnPhpjjLcAAAAAAgC3ABUCLgSTAAgAHAATQBAAAAABXwABARUBTBQSAgcWKzY0NjIXFhQGIhMXFhcWBicmNxIlNhcWFxYHBgcG1lFxKidRcTkaag8PY0ycERYBDyMLBgILIUg2NmZyUSgpclEDIAUSXl5gBg3GAQCjFQoFAg0ZNlVVAAAAAAIAlgAVA28FrAAIADAAN0A0AAQFAgUEAn4GAQIABQIAfAADAAUEAwVnAAAAAV8AAQEVAUwKCSMhIB8YFgkwCi8UEgcHFiskNDYyFxYUBiITIj0BNC8BJicmNzY3NjMyFxYXFgcUDwEmIyIHBhUUFxYfARYdARQjAbFRcSonUXEaGo1NkAEBHx8+XpTIYzoFAQEBYinSfTUYJSRLMH4cZnJRKClyUQHvGxVYazturFVERDROi1GBDw4PDQHcUiU2LzY1PSdnpBcfAAAAAAEAaQAXAxYDEQAgAAazHBUBMCsBJgcGBwYXFhcWFxY3Nj8BNhcWDwEFPwEmNzY3NhcWFwYCqoNGRTExAgRKSg4OEiFRZTUDBAUQ/WlFZI8/LYaJkCEjBQIWLgUFNDMVKTEyAgICBBUaDQcHJm63uBx8voowMUkQIRcAAP///9f/8gKTBrEQJgIMPQARBwDC/1H/hQAJsQABuP//sDMrAP//ACn/8gHPCAoQJgIMFAARBwDY/3D+wAAJsQABuP//sDMrAP//ACz92ALgBYYQJwDY//r8PBEGALcAAAAJsQABuPw8sDMrAP//ABf9NwG9BeQQJwDY/172ShEGAJsAAAAJsQABuPZKsDMrAP//AEf+GQVqBLEQLwDD/w369Ec7EQYAuAAAAAmxAAG4/3awMysAAAAAAQCW//IBWQXkAAoAN7MCAQBIS7AJUFi2AQEAABYATBtLsAtQWLYBAQAAFQBMG7YBAQAAFgBMWVlACQAAAAoACgIHFCsXAic3NhcSAwIHBrsLGZUaAhEICQQlDQUBoUMMKP7C/en95AhPAAD//wBo/icGogNpECcB8gMp/jYRBgDVAAAACbEAAbj+NrAzKwD//wBtAAYDCQUIECcB8wBsBAARBgC2AAAACbEAArgEALAzKwD//wBoAAIGogRpECcB8wJAA2ERBgDVAAAACbEAArgDYbAzKwD//wBoAAIGogT1ECcB9AJVAzMRBgDVAAAACbEAA7gDM7AzKwD//wBv/ZoE2gNhECcB8gK1/4IRBgChAAAACbEAAbj/grAzKwAAAQBv/ZoE2gNhADAANEAxGhgSAwQBAUoAAgABBAIBZwADAAQFAwRnAAUAAAVXAAUFAF8AAAUATyQSJCYsJwYHGisBFgcGBwYHBiMiJyYnJjUQJTY3JicmIyIHJic2NzYzMhcWBRY3Ng8BBAcEERIlNjc2BLkSEQkEBRSTt49zuGWdAVp9tXVFhkFsYTErP2QzOThtbQFWeGcTB0f+xe7+vwECBpdTU/5sAmo9BQYEGRMeWIjjAYzWTSQWEB53Eh6YRSUZGWEjAwEQqAl7pf7e/qACAQoKAAD//wBv/ZoE2gVYECcB8gH7BEURBgChAAAACbEAAbgERbAzKwAAAQAoAAIDmAPcABUAGEAVCgACAEgAAAABXwABARUBTC0jAgcWKxMGFxYzMjc2JyYlNzYXABUUBwYlIBPnAxUxeMR8QTRW/slACyoBwB1q/pH+h1ABRjobPUonaa3Zqxwi/qH7SjrZAQFOAAD//wAoAAIDmAXsECcB8gEdBNoRBgCjAAAACbEAAbgE2rAzKwAAAf/7/dkCuQI2ABcABrMTBwEwKxMkEzYnMDc2FxYXFhUUBwYHBgcGJyYnJh0B3CMMeWgNBRMnVWJao2xgNBAoCxv+b30BW3TnhBABAkiezbOglF8/FgwVMxQxAP////v92QK5BEsQJwHyAV8DOREGAKUAAAAJsQABuAM5sDMrAAABAGr94wjBAvkANQBDQEAbERADBAUGAgIABAJKLQEFSAAFBAWDAAMAAgMCYwYBBAQAXwEHAgAAFQBMAQAqKCYlIyEWFAsJBQMANQE1CAcUKyUiJwYnJicWBwIlJicmAyY3FwYVECEgNzY1NAM3NhcWFxY3Nj8BMxcWFzInJic3NhcWBwYHBgeEnFhgbnotAxFe/evTk8gBAWhuOQGfATt4KnVgGBtECD99kAsQexALl6gCAU5tERVWAwJPXAGAgAEBLzNU/jgCAV2AARfD5CG7mP6Mw0NPQQEjkx88lhFtBQaDx8OPAaM22H4UK7Gkj2x9AAD//wBq/eMIwQUcECcB9AVEA1oRBgCnAAAACbEAA7gDWrAzKwAAAgBp/eQJ1wMAAAoAMwA0QDEvJSQDAAEaAQQAAkoAAwABAAMBZwAGAAUGBWMCAQAABF0ABAQVBEwpJDYhEiYgBwcbKyUhIDc2NzQnJiMiARYXAAUyFxYHBgcGISMiJxYHAiUmJyYDJjcXBhUQISA3NjU0Azc2FxYGQgE3AQRoSgEnLWbi/VkxjgFuAWRsTKEFBKKr/p3r2j8EEWH97tSQygECaW45AZ8BO3gqdWAaGTi2UTlmPzE4/sldAQJHAixdyrd2fjI7T/48AQFcgAEUwukhu5j+jMNDT0EBI5MhPoYAAAD//wBp/eQJ1wVDECcB8gejBDERBgCpAAAACbEAAbgEMbAzKwAAAgBqAAEF1AXlAAoAJgA0QDEcFAIAAQ0BBAACShgBA0gAAwABAAMBZwIBAAAEXQUBBAQVBEwLCwsmCyQbFyYgBgcYKyUhIDc2NTQnJiMiASYnNDc2MyE2NyYDAic3NhcTACAXFhUUBwYhIwJEATcBA2lKJyxm4/15ogIIBg4BKyAhARUaD5oZARABDAHcWB2ksP6f6rhROWY/MTj9sX8kBgYGNDQEAegCSkJDCyT8BwE6u0BTuneA//8AagABBdQF5RAnAfIDzwQvEQYAqwAAAAmxAAG4BC+wMysAAAEAaf2GBJYESQAyADBALRwaEAMCAQIBAAMCSgABAAIDAQJnAAMAAANXAAMDAF8AAAMATzIwLCssJwQHFisBFhUUBwYHBiMiJyYnJjUQJSY3Njc2MzYXFhcGByQHBhUUFxY3Nj8BNgcGBwQHBhcSJTYEjwYGAxd/37STgUidAVbQOyFtcZK1cwcIBCr+q6EicE2GMIuLIQoMLv6OweQBAQIKgP5YDTRlCgUFFychQYnOAYOzme6DT1IBaAcIFG2DtyceR1c7FggVEQUlKowEcofs/rQCAQAA//8Aaf2GBJYGXhAnAfICKQVMEQYArQAAAAmxAAG4BUywMysAAAH/rwAAAUYAtAALABNAEAAAAAFdAAEBFQFMMzICBxYrJzU0MyEyHQEUKwEiUEsA/0tL/0tNGU5OGU0A//8AZwACBm0F+RAnAfIEmATnEQYA3AAAAAmxAAG4BOewMysA//8AbP5LBRQE3xAnAfMClwPXEQYA1gAAAAmxAAK4A9ewMysAAAIAaAACBtYF9QAZADgAI0AgOComCgkFAEgAAAEAgwABAQJfAAICFQJMMzEfHSYDBxUrAQYEFxYHBicmJzcWNzY3NicmNzYlNhYPAQYBBhcWBQQ3Njc2NzYnJicmJzc2FRESBwYhICcmNzY3A1wBARIeJD1Kvl9iDaWLTwkHj60EBgE4FSAKJPT9w0VNdQFbAWDLcGsuBAMCBQcHF5clEp7k/hj+erPLAgJPBK0tMV1sVmYHAx+NOh4QLTAfJam4JgMLG2gZ/eT/c6wICDQcQx2xpx5Dzs7OXhYt/QD+OWiXY2/2mJ0AAAABAGr+DQTcBd0AFgAmQCMTEgYDAEgCAQABAQBXAgEAAAFfAAEAAU8BAA0LABYBFgMHFCsBJDc2JwIDNzYXExIFBicmEzY3FwYHAgKnAQtjJwQSLJQcASAQ/crZlc0CAWVuOgEC/sUGqELaA0cBukAMG/rj/XUJA12CASG93yG/jP5/AAACAGP9DwQHAy0AGQAnACdAJAQBAEcAAgEAAQIAfgABAgABVwABAQBfAAABAE8dHBsaIQMHFSslJiMiBxMWBwYnAyY3NjcSNzYXFhcWBwYnJiUeATI1NCcmJyYiBw4BApuWdXYgDQJYNwINCB8pd0lefMezLhp6OCAE/mutykYiPHYOJBcsR0UaEv2uWlo4PAGT83qfKgEYb5JzaPiKdjcHAfAJJhYySoMfBAgObgAA//8AUf5tBS4DexAnAfICMAJpEQYA3wAAAAmxAAG4AmmwMysAAAIAbQAGAwkDIwAJABYAGUAWAAEAAYMAAAACYAACAhUCTBUWIwMHFysBBgcGMzI3NicmJzYyFwQRFAYgJyY1NAFwewEBza0WGug3RRMhCgGRuP7BY0ECVaZ3fmyCiCC4GgSY/seYr3FIacUAAAIALP3YAuACuwAdACcAN7UeAQACAUpLsApQWEAOAAEAAgABAmcAAAAVAEwbQA4AAQACAAECZwAAABYATFm2IyEmMAMHFislMAcGJyY1NDc2MxYXFhcWBwYHBgcGBwYnJicmNyQTJicmIyIHBhcWAkCMxUs4TE+OqFxEAgENEzlWp2xgNBAoCxsiAbJIDTkuP14mGQYPAQQGYEhqmYqOAbaG1VlOdWCSYT8WDBUzFDEJdAHPzEk6bEY9ggAAAQBH/hkFagL1ACUAJkAjFRQHAwIAAUoAAAIAgwACAQECVwACAgFfAAECAU8pKSIDBxcrAQYHJyYHBgcFFgcGBwYFBCcmEzY3FwIXFiUkNzYvASYnJjcSNzYFagYgLsBcVx8BBpkBAVW0/pb+xpOaLhpIb3JTXAEwATWUUUj0exgXL1XmhgLIPYYCCVtXkTIeeY5w6QICmaIBJKmJH/6gprcCAqxcDCsVPzyfASFdN///AEf8bQVqAvUQJwHzAaD8ehEGALgAAAAJsQACuPx6sDMrAAACAUYEWANABqcAAwAHAAi1BgQCAAIwKwE1JRUlNSUVAUYB+f4HAfkEWWHOYVBhzmEAAAAAAgEQBOQDkwdiABEAOwBMsQZkREBBBwEDABwBBAMCSgACBwEAAwIAZwYBAwAEAQMEZwABBQUBVwABAQVgAAUBBVABADs5ODYxLy0qJSQXFQARAREIBxQrsQYARAEiBhUUFxYXNz4DNTQnLgEFFhcWNz4BNzY/AScmJyY1NDc2MhcWFA8BFxYXMxUjJi8BBgcGIwYDNTMCqi8tUhQrDwMFAwIHCiX+hgcKIFEpUSgvGg4efioHCSTzKAwNCR4VJgMDJA5PPXo+RL4HOgcQKSo/HgcNJAcPDg0HGxUcHPFhIGoCASgnLTUcBhtmESAgGmxpIVQpHgEBAVMBAgeKVSwBAToDAAACAS3+EQMNAEMAAwAHAAi1BgQCAAIwKwE1JRUlNSUVAS4B3v4iAd7+EWbDZUVlxGUAAAAAAQELBQsC6gY1AAMABrMCAAEwKwE1JRUBCwHeBQxlw2UAAAAAAgExBNMDGAb/ABsAJwA1sQZkREAqCQEAAwFKHAEDSAADAAACAwBnAAIBAQJXAAICAV8AAQIBTxsYERMQBAcXK7EGAEQBJicOAQc1Nj8BJicmNTQ3NhcWFxYVFA8BFxYzJzYnJicmBwYHBhcWAxg3RzS1f5lgGmInIDo/TScdMQ4JHCAcqBoBAisnHSMIEHsLBYsBCEpwB00IaBsbMCc6TCwwFgodMU0hLRsBAhE8KTwPDQ4SJUkoAwAAAAABATj+rgMX/9gAAwAGswIAATArATUlFQE4Ad7+r2XDZQAAAAABAOYFIANaBt0ANgA4sQZkREAtFAEDAAFKMy8iBwQASAADAQIDVwAAAAECAAFnAAMDAl8AAgMCTyspQi4hBAcXK7EGAEQBBjMyNjU0LwE3Nh8BFRYHFgYjIicGIyImIyY3PgE/ATU2HwEVDgEVFBYzMjY3Nj0BNzYfARUWAk4BaSkoBgEBJCkBCwEBT09eJyR3BgoGnxQCBQQBKCEBBgYvMSsuAgIBJyEBAQZKbSssWSoCASIhAQFOPGNlR44BDuAQKRkBASYnAQIpNwwyMD9BLlgBASEhAQEkAAAAAgHpBf4DqwfBAAcADwAqsQZkREAfAAMAAQADAWcAAAICAFcAAAACXwACAAJPExUTEAQHGCuxBgBEADI2NCYiBhQkFAYiJjQ2MgKLfFVVfFQBc4K8goK8Bk1Ve1VUfZ28g4O8ggAAAAABAIYGLgNBBywAEgAasQZkREAPBAICAEcBAQAAdCElAgcWK7EGAEQBBgcmJzYzMhYzMjc2FxYHBgcGAWpeWxsQUWRFpCN9MjUKDCAZL0wGhghQEhXSFQ0NBw0vJCI2AP//AbgGYwNfCMARBwDYAP//dgAJsQABuP92sDMrAAAA//8BuP5cA18AuREHANgA//dvAAmxAAG492+wMysAAAAAAgFaB1AD9wpKABsAJwBCsQZkREA3DAECACIBAwICSgcGAgBIAAAAAgMAAmUEAQMBAQNXBAEDAwFfAAEDAU8dHBwnHScbGBMSEAUHFSuxBgBEARYXNjc2NxUGBwYPARcWFx4BBi4BNTQ/AScmJwEyNTQnJicHBhQXFgFbRmFTc6CPd6skHik6Ci9hJXLHeBMNKyUnARh+WB5GFBESHwkiAgp8R2MOXgqDHB8sDQIZM8CMAXRnKj4pAwIB/uxsTSMMFjElVB42AAABAZEHVQQ/CPoABgAnsQZkREAcAwECAAFKAQEAAgCDAwECAnQAAAAGAAYSEQQHFiuxBgBEAQMzGwEzAwKM+obQ0Ib6B1YBo/7HATn+XQAAAAEA8QF2ArkDPgADAAazAgABMCsBFwcnAdfh5uEDPuHm4QAAAAEAcwARAgcFeQAJAAazCQUBMCsBEhMWBgcCATc2AQ7uBwQcVyH/AG4cBUb9QP6c4xcXAgUCuYgiAAAAAAEAcwARA7gFeAAZACRAIRUUCgMASAgBAUcAAAEBAFcAAAABXwABAAFPGRcSEAIHFCsBEhcUBwYHBgcCAzc2FxYXFjMyEzcXBwIlIgGtWAEHBwYZRiD/ahwRGC5CqN0hBHsDFP57MAMs/ma5iQ8PAwwRAgkCtoQjLUFzqAE9LxA2/g4CAAEAcwARBJcFdwAgADxAOQwBAQIEAgIAAQJKCgEARwQBAgECgwMBAQAAAVcDAQEBAGAFAQABAFABAB4dGxkXFhQSACABIAYHFCsBIicGJxIVFAcGBwIBNzYXFhcWFzI/AR8BFjMyEzUXFQIDfoFDWLZZCwVhIf8Aax0OIRVPdJAKBnsFBmWPAXoBAzBthhv+VIyvFgoZAgQCu4MiJls5zAHGfwKMwgE3MQVI/jIAAAAAAQBhADYDQgWQACAAKEAlHxwaCwQAAgFKAAIAAoMAAAEBAFcAAAABXwABAAFPGRgiEQMHFisBFiUHBickJyY3NjcmJyY3NiU2FxYPAQYHBgcWBRUUBwQBCtoBXgQCLP6V+kojduTWWEEPQAHmIwQCBhYODe6mugEVAf7BAXBaDLQ3AhGkMT7SfVxoSy3H0Q8NChtpQUANRJx6AicrigAAAAIAVABYBCUFoQAHABYAHkAbDw4NAwBIAAABAQBXAAAAAV8AAQABTy8jAgcWKwEAFQYlJCcmASYTNj8BJzcAExYHBgcgAkz+xgEBMgFeAwT9HGFkUcEaTnwB6hkOoGzQ/tsEPf6axO0CBOb6/gWjAQfV4h861v43/lL7f1YBAAAAAQB/AA8EkQVyAA4ABrMMAwEwKwESFwcmJyYDBCcmJzQXBAPBE7x9YDg4Cf3/jSoDGgEyBTn8MceTYNreAiAsTxnOIAlzAAAAAQBQABMETwV5AA4AEkAPCgUCAEgAAAAVAEwSAQcVKwEAAyMCATc2FwATEhM2FwRP/sGJb4j+wWIJCgEkZnf9CwsExP2L/cUCGAKZpBAV/aH+cQHpAgAVDAAAAAABAFAABARPBWoADgARQA4OCQQDAEcAAAB0GwEHFSslBicCAwIBBi8BABMzEgED2goM9n5l/tsKCWIBP4hviQE/FQ4YAd0CDP5v/aMVD6QCmwIX/cP9jAAAAgByAA8DsQWXABAAGwATQBATDQwABABHAAAAdBcVAQcUKwEEEzY3NhcWFxYXEhcHJicmARY3JwIjIgcGBwYChP3uBwRVdaRNPX0JGJ58PSlA/qxk0QYarUYkJAkQAolVAV/neKUnE0WP6v2Wk5I0ZaACCSwtPAEJNzdAfQAAAAADAJYAGQPsBWYAEwAnACsAK0AoKQECSCsqAgFHAAIAAwACA2cAAAEBAFcAAAABXwABAAFPKCgoIwQHGCsBNDc2MzIXFhcWFRQHBiMiJyYnJgE0NzYzMhcWFxYVFAcGIyInJicmARcBJwK2LC9AKiMkFBUtLj8rJCQUFP3gLS5AKiMkFBYuLj8rJCQUFAKhkP1pjwEsPy4tFRUjIypALywUFSMkA2ZALS4WFSMjKkAuLRQWIiUBKUr6/k8AAAEAP/55AvcCgAADAAazAgABMCsBFwEnAn94/cJ6AoBL/ERRAAEAQv6XAagBEgASABpAFwIBAAABXwABARUBTAEADg0AEgESAwcUKwE2BwYHBicmNzY3Ni8BJicmNzYBCZ8LDf00FAkWTzY2BxpEIR8LFgERAc35lh8dDhA6VlVIBQQsKjx2AAABANoBiwXwBl8ACQAZQBYCAQBICQgHBgUFAEcBAQAAdBIQAgcWKxMhGwEhARMJARPbAe+bmwHv/nCZ/m3+bZkEhwHX/in+2/4qASP+3QHWAAEAaAACBqIDaQAZABhAFRkKAgBIAAAAAV8AAQEVAUwrJQIHFisBBhUUFxYFBDc2Azc2FxYVFAcCISAnJjU2NwEeIS91AYMCFb46dW0RFlErgP1W/pqzywFQAtx8XFtFqwQFmzABWYEUK5vMcln+9mNw9ZWgAAAAAAIAbP5LBRQC8QALACoANEAxHxcWCAQCAAFKAAMEAQACAwBnAAIBAQJXAAICAV8AAQIBTwEAKCYcGhEPAAsBCwUHFCsBBgcGFxY3NjcmJyYTEAcGJSYnJhE0NxcGFRAhIDc2NwYnJjU2NzYzMhcWA9Z0Ih1gRmA9IQovMPZxpv6n44/GZm45AakBOXohBNGBgAEiV650RX0CNAGLehoSDwkQiz5A/ov+1oXEAwFZewEeztcgvJf+i8c2bS02NZdxW+dWmgABAqwHEQMlCT0AAwAGswIAATArAQM3EQLjN3kHEgHkR/3qAAABALkG7QJfCUoAFgAUQBEVCgkDBABHAAAAFwBMJgEHFSsTNzY3Jjc2FzIXByYHBhcWNzYXFhUHBs4VPjCXESHIX0sj1jYOCi/NJAYOAW4G7pEdFB+H8wJIUThuHRZsMwoFDBVcHgAA//8Aaf1hBqMDaRAnAfUCZP4zEQYA1QEAAAmxAAO4/jOwMysA//8Ab/2aBNoDYRAnAfUB3f/iEQYAoQAAAAmxAAO4/+KwMysA////+/3ZAsYEwBAnAfQAkQL+EQYApQAAAAmxAAO4Av6wMysAAAIAZwACBm0EHgALACoANUAyHBsTEggFAgABSgADBAEAAgMAZwACAgFdBQEBARUBTA0MAQAlIxgWDCoNKQALAQsGBxQrASIHBhcWNzY3JicmASAnJjc2NxcGFxYFBDc2PwEGJyY1Njc2MzIXFhMSIQUidCIdYEZgPSEKLzD95f6OrMoBAVBlRU5yAVkBTrHXCgLRgYABIleudEV9BQj9rwNhi3oaEg8JEIs+QPyhYXD3laAj/XWpDQ0eJZAcLTU2l3Fb51ab/qX+MAAAAAEAZwACBzkFygAeABpAFx0XDQwEAUgAAQEAXwAAABUATCklAgcWKwEWBwYFBiMgJyY3NjcXBhcWBQQ3NicmATcBNg8BBQAGYwEGNP53o8v+qqzKAQFQZUVOcAFYAcvcQQEC/fIlAyQqBxf9XwHkAZ0fG+hVJGFw95WgI/11qAwQmi4oiQG6vAEmDyyQ5/5PAAIAaAACB0kGgAAeACQAG0AYIRUUCAIFAUgAAQEAXwAAABUATCktAgcWKwEmATcBNg8BBQAXFgcGISAnJjU2NxcGFxYFBDc2NzYBBwE3ATYFqlD+eSUDJCoHF/1fAa8IBarl/pD+mazJAVBlRU5zAVgBfO4sIREBiBP81hgDExkBsqYBRbwBJg8skOf+jtqXcJZhcPeVoCP9da0JCowaKxYE0Gj+4YABHQkAAAABAFH+bQUuAo0AGQAeQBsVCwoDAUgAAQAAAVcAAQEAXwAAAQBPKSMCBxYrARIHAiEgJyYTNjcXBhcSJSQ3NicmJzc2FxYEq4MYRf3K/uCOnB8PU249AgQBnwE6dzobEldmEw0NAmD+v7L+AZipARuOsiHHj/6MAgLBXXlQ1JUaDAwAAP///68AAASgBCEQBgHdAAD//wBoAAYDCQZXECcCDgAkBIwRBgC2AAAACbEAAbgEjLAzKwAAAQBd/5ED7AJfABgAHUAaGAECRwAAAQCDAAEBAmAAAgIVAkwhJCQDBxcrFzY3PgE3NhcWFxY7ARUjIAMmJyYHBgcGB11XXV6cUJwEAxIQfk1k/u8JAggOJFxyXB4m7IqLdgUJhFVwYbUBL2IOGBEq4rhQAP//ACz92ALgBJgQJwHzAEgDkBEGALcAAAAJsQACuAOQsDMrAP//AEf+GQVqAvUQBgC4AAD//wBtAAYDCQMjEAYAtgAA//8A8QF2ArkDPhAGAMcAAP//AHMAEQIHBXkQBgDIAAD//wBzABEDuAV4EAYAyQAA//8AcwARBJcFdxAGAMoAAAABAHMAGwQNBXcAIQAnQCQcFBAPBwYGAQABShoBAUcAAAEBAFcAAAABXwABAAFPLCMCBxYrASY3NhcWFwcmBwYVFhcWNxcGJyYnEgcGBwYHAgE3Nh8BFgH9JytCv4JgJ8tbLAFEibwYgJTWe2sNAwkDYh7+/XMVDTswA9CCa6QBAXRUTWs0Tk0UJzyUPQIDZP5Z+jsnCxkB9gK+jRonspMAAgBuABkETgV0ABAAIAArQCgYFwgDAkgFAQIAAoMBAQAAA18EAQMDFQNMAAAgHhQSABAAECgjBgcWKwEWFxY3NgMmAQYHAhcWNzYTFwYjIgMCASc3NhcAExAnIgKGHjQzQ8l9WP79gSzLOxpOlz8lRrX1AwQBZi1YEBsCIwH5ogHSgz8/AQEBUO0BC8NT/n16NwEBAQD8vgEdAUICHCicHBv94/4Y/sUBAAAAAAEAcAAMA68FfwAcADJALxwBAAMBShQSEQMBRwACAAEAAgF+AAEBggADAAADVwADAwBfAAADAE8sIiQhBAcYKwEmIyIHBhcWBTI3Njc2DwEEAScSEyQDNDcSFzIXAvOHRYxOTCtSAQgcMZUsGwcr/q/+jkl26f7CAiBz+5F0BJsjYmBAewMhZQIBHrbK/eNaARcBE0MBCk1LAQoBZwAAAP//AFAAEwRPBXkQBgDOAAD//wBQAAQETwVqEAYAzwAA//8AcgAPA7EFlxAGANAAAAABAFIB2QOuAnEAAwAeQBsAAAEBAFUAAAABXQIBAQABTQAAAAMAAxEDCBUrEzUhFVIDXAHZmJgAAAEAUgHZB64CcQADAB5AGwAAAQEAVQAAAAFdAgEBAAFNAAAAAwADEQMIFSsTNSEVUgdcAdmYmAD//wBSAdkHrgJxEgYA/wAAAAL//P4xA07/0wADAAcAKrEGZERAHwADAAIBAwJlAAEAAAFVAAEBAF0AAAEATRERERAECBgrsQYARAEhNSE1ITUhA078rgNS/K4DUv4xi4yLAAAAAAEAGQPBAUQFtgAHABlAFgIBAQEAXQAAACIBTAAAAAcABxQDCBUrEyc2EjczBgclDBZiOHtCJQPBFloBDHn+9wABABkDwQFEBbYABwAZQBYAAAABXQIBAQEiAEwAAAAHAAcUAwgVKwEXBgIHIxI3ATUPGmI1ekYgBbYWZP73cgEd2AAA//8AP/74AW0A7hIGAA8AAAABABkDwQFGBbYABwAZQBYAAAABXQIBAQEiAEwAAAAHAAcSAwgVKxMWFyMmAic33yVCey1tGA4Ftvv6XgEcZRYAAgAZA8ECtAW2AAcADwAkQCEFAwQDAQEAXQIBAAAiAUwICAAACA8IDw0MAAcABxMGCBUrASc2EzMGAgchJzYSNzMGBwGWDzh6ex47Df3XDBZiOHtCJQPBFtcBCHP+32EWWgEMef73AAACABkDwQK0BbYABwAQACRAIQIBAAABXQUDBAMBASIATAgIAAAIEAgQDQwABwAHFAYIFSsBFwYCByMSNyEXBgIHIzYSNwE1DxpiNXpGIAInDhhgOH0aQg0FthZk/vdyAR3YFlv+9npkATRdAP//ABn++QK0AO4RBwEHAAD7OAAJsQACuPs4sDMrAAAAAAEAewAAA4kGFAALACBAHQsKBwYFBAEACAABAUoAAQEkSwAAACMATBUSAggWKwElEyMTBTUFAzMDJQOJ/qAxxDH+tAFMMcQxAWAD5x/7+gQGH6oeAaH+Xx4AAAAAAQB7AAADmgYUABUAKUAmFRQTEhEODQwLCgkIBwYDAgERAAEBSgABASRLAAAAIwBMGhQCCBYrASUVJRMjEwU1BQMTBTUFAzMDJRUlEwI5AWH+nzHGMf6mAVorK/6mAVoxxjEBYf6fKwHnH6gd/oUBex2oHwErARsfqB4BfP6EHqgf/uUAAQCkAfQCXgPjAAsAGEAVAAABAQBXAAAAAV8AAQABTyQiAggWKxM0NjMyFhUUBiMiJqRxbGl0c2prcgLseX58e3eBgwADAJj/4wWuAPIACwAXACMAG0AYBAICAAABXwUDAgEBKwFMJCQkJCQiBggaKyU0NjMyFhUUBiMiJiU0NjMyFhUUBiMiJiU0NjMyFhUUBiMiJgS9PTk6QUI5M0P97T05OkFCOTND/e49OTpBQjkzQ2pDRUVDQUY/SENFRUNBRj9IQ0VFQ0FGPwAABwBk/+wJOwXLAAkAFAAYACQALwA7AEYATUBKDQEJCwEHAAkHaAAAAAIGAAJnAAEBA18OBQIDAypLCgEGBgRfDAgCBAQjBEwVFUVDQD46ODQyLiwpJyMhHRsVGBUYEyMkIiIPCBkrExQWMzIRECMiBgUUBiMiJjUQITIWJQEjCQEUFjMyNjU0JiMiBgUUBiMiJjUQITIWBRQWMzI2NTQmIyIGBRQGIyImNRAhMhbsU120tF1TAe2hnJWjATiYpQJp/NWUAysCoFNdW1lZW11TAe2im5SjATeWp/s4UV1bWVlbXVEB66KblaMBOJanBAKqqgFUAVKoqubn7t8ByfDb+koFtvwCq6mnraulpavm5u/dAcns3aupp62rpaWr5ubu3gHJ7AAAAP//AIUDpgE/BbYSBgAKAAD//wCFA6YCsAW2EAYABQAAAAEAUgB1Ah8DvgAGAAazBQEBMCsTARcJAQcBUgFWd/7fASF3/qoCJwGXRf6i/qFHAZcAAAABAFAAdQIdA74ABgAGswUBATArCQEnCQE3AQId/qh1AR/+4XUBWAIM/mlHAV8BXkX+aQAABACY/+MDSgW2AAMADgASAB0AJ0AkBAEAAAFdBQEBASJLBgECAgNfBwEDAysDTCQiERIkIhEQCAgcKwEjAzMDNDMyFhUUBiMiJgEjAzMDNDMyFhUUBiMiJgMHaTPP4Xg6P0A5NET+7Wkzz+F4Oj9AOTREAZMEI/q0iEZCQEc/AXEEI/q0iEZCQEc/AAAB/nkAAAKPBbYAAwAZQBYCAQEBIksAAAAjAEwAAAADAAMRAwgVKwkBIwECj/x5jwOHBbb6SgW2AAIAJwI5Ap4FxwALABUAH0AcAAEBA18AAwM6SwAAAAJfAAICOwJMIyMkIgQJGCsTFBYzMjY1NCYjIgYFECEiJjUQITIWsFJeXlZWXl5SAe7+xJ6dATuengQAqKalq6qkpan+N+zdAcXoAAAAAAIAFAJKArQFvAAKABQAMUAuDgEEAwYBAAQCSgYFAgQCAQABBABlAAMDNksAAQE3AUwLCwsUCxQREhEREAcJGSsBIxUjNSE1ATMRMyE1NDcOAw8BArR9kf5uAZiLff7yBgUYHh4LqAMUysplAkP9zcOGSwwnLS0R9gAAAAABADsCNwKJBaoAHQBEQEEcFwIDABYKAgIDCQEBAgNKBgEAAAMCAANnAAUFBF0ABAQ2SwACAgFfAAEBOwFMAQAbGhkYFBIODAcFAB0BHQcJFCsBMhYVFAYjIiYnNR4BMzI2NTQmIyIGBycTIRUhBzYBSJGwqqZKiyk4jDZfbm1mOUwfOyEB7/6DFD4EaI97jJsfF4MiJlNZTlgRCCkBoGjmDAAAAAIAKQI5AqIFxwAXACMAPkA7BQEBAAYBAgELAQUCA0oAAgAFBAIFZwABAQBfAAAAOksGAQQEA18AAwM7A0wZGB8dGCMZIyQlIyIHCRgrExASMzIXFSYjIgYHMz4BMzIWFRQGIyImBTI2NTQmIyIGFRQWKdvbSjE0U42WCggdcVV9lKaNma0BRFFjWFZVcGoDwwEFAP8PchKZpis7lH6QpNJjXWNPW1o7WXwAAAABADkCSgKPBbYABgAlQCIFAQABAUoAAAABXQABATZLAwECAjcCTAAAAAYABhERBAkWKxMBITUhFQGiAV7+OQJW/qACSgL4dF788gAAAwAzAjkCkwXHABUAIgAtADZAMykgEAUEAgMBSgUBAwMAXwQBAAA6SwACAgFfAAEBOwFMJCMBACMtJC0aGAsJABUBFQYJFCsBMhYVFAcWFRQGIyImNTQ2Ny4BNTQ2AxQWMzI2NTQmLwEOARMiBhUUFhc2NTQmAWR8l5SwpYqSn0lVSjmdNVRWWlRdURxIRqxES0RRjE4Fx3ZogkxKnnGJgHRFdC4uXURmfv1mPElJPD9PHAoiVAHvPDkvRyE2YTk8AAAAAAIAIwI5ApwFyQAWACIAPkA7CgECBQYBAQIFAQABA0oABQACAQUCZwYBBAQDXwADAzpLAAEBAF8AAAA7AEwYFx4cFyIYIiQkIyIHCRgrARAGIyInNRYzIBMjDgEjIiY1NDYzMhYlIgYVFBYzMjY1NCYCnNrUUzExXQEUFQojdEGDmamImLD+uFFfVVdUc2cERv7y/w90FAFGMzSSg4ilyltfV1FfVT5hcgAAAAABAG0DIQLDBccAEgAvQCwMAQACAUoAAAACXwMBAgI2SwUEAgEBAl8DAQICNgFMAAAAEgASIxETIwYJGCsBETQmIyIGFREjETMXMzYzIBURAkxOUHJbdGAOCkuRAQIDIQGkVEdpev6kAplYZfr+VAAAAQBiAAAEIwW2ABEAMUAuAAcACAAHCGUEAQADAQECAAFlAAYGBV0ABQUiSwACAiMCTBEREREREREREAkIHSsBIRUhESMRIzUzESEVIREhFSEBuAE0/symsLADEf2VAkT9vAGLgf72AQqBBCuX/emXAAEARAAABEgFyQAlAFpAVwIBAQADAQIBGAEHBgNKCwECCgEDBAIDZQkBBAgBBQYEBWUAAQEAXwwBAAAqSwAGBgddAAcHIwdMAQAiISAfHh0cGxcWFRQQDw4NDAsKCQYEACUBJQ0IFCsBMhcHJiMiBh0BIRUhFSEVIRUUBgchFSE1Nj0BIzUzNSM1MzU0NgKwyZ48mJN6fgGk/lwBpP5cQUoDG/v8zsjIyMjgBclQg0eHgbqBpoEhZIgsmo0w8yOBpoHPss0AAAAAAwCa/+wF0QW2ABYAIQAqAFdAVAwBCQQEAQEAAkoABAUBAgYEAmUACQAGAAkGZwAKCghdAAgIIksAAwMlSwsBAAABYAcBAQErAUwBACooJCIgHh0cGxkTEhEQDw4LCgcFABYBFgwIFCslMjY3FQYjIiY1ESM1PwEzFTMVIxEUFgEUBCEjESMRISAWATMyNjU0JisBBU4iVgs8bm2BnZ0+Yt3dNP6R/uv+9kClAQYBAP79oTTIuay3UnUOBH0eiIoBz1BFv9OB/kdNUgOX4+r9wQW20/3ukaKRjgAAAAMAc/7FBNMGFAAaACcAKwBNQEoLAQgJAUoFAQMGAQIBAwJlAAsACgsKYQAEBCRLAAkJAV8AAQEtSwwBCAgAXwcBAAArAEwcGysqKSgjIRsnHCcRERERERUkIg0IHCslIwYjIgIREBIzMhczJj0BITUhNTMVMxUjESMlMjY9ATQmIyIGFRQWASE1IQOaCXPl1+/w1t93DQv+QAHAppych/6eqpmbqpKbmgKV/GIDnpOnASYBDwEPASyiU0mFgbi4gfsld7nOI+nH48/S1v5OgwABAD//7ASJBcsAJgBeQFskAQALJQEBABABBQQRAQYFBEoKAQEJAQIDAQJlCAEDBwEEBQMEZQwBAAALXwALCypLAAUFBl8ABgYrBkwBACMhHx4dHBkYFxYUEg8NCwoJCAUEAwIAJgEmDQgUKwEgAyEVIQcVFyEVIR4BMzI3FQYjIgADIzUzJzU3IzUzEgAzMhcHJgMb/sFPAf799AICAc/+QSXLqpyZkqvt/t8uppgCApikJwEk7cmlR6YFNf5tgTlALYG0xUKWQQENAQGBKixQgQEFASRhi1YAAAAABACN//gGCgXBAAMADwAXACsAWUBWIAEIASkhAgkIKgEGCQNKAAkLAQYDCQZnAAMABQQDBWgACAgBXwcKAgEBIksABAQAXwIBAAAjAEwZGAAAKCYkIh8dGCsZKxcVExEODAgGAAMAAxEMCBUrCQEjCQEUBiMiJjU0NjMyFgUUMzI1NCMiJSImNTQ2MzIXByYjIhUUMzI3FQYFH/zVlAMrAX+plIuqp5SNqv4VsrCwsv3Kpra8q2hYIVFQ4NxiWk4FtvpKBbb7mJ+3uZ2euLqc7u7r27GhqLMjZx/u6yFlJQACAHf/7AOcBcsAHAAkAD1AOiMZDw0MCgYBBAFKAAEEAAQBAH4ABAQDXwADAypLBQEAAAJfAAICKwJMAQAgHhQSBwUDAgAcARwGCBQrJTI3Mw4BIyImPQEGBzU2NxE0NjMyFhUUAgcRFBYTNCMiBhURJAJ9rhJfCJmOlqBgYE5ylod1h86vUq5/Qz4BAG/VprK1qfMjFnEVJgHyip+hirn+0Er+5Wh7BCvCVmz+S4kAAAQAyQAAB8MFtgAPABsAJwArAENAQAIBBQIKAQgEAkoABQAHBgUHZwAGAAQIBgRnAwECAiJLAAgIAF0KCQEDAAAjAEwoKCgrKCsTJCQkIxURFRALCB0rISMBIxIVESMRMwEzJjURMwEUBiMiJjU0NjMyFgUUFjMyNjU0JiMiBgM1IRUEx7v9TAgQl8ICqggOmAL8oZOLoqGTi6L+IlFdW09PW1xSVgIABMv+4Gz8wQW2+zr1igNH/LejuLugo7W7nXJ2dXNzcHD9IIeHAAIAXALdBaoFwQAiADMAPkA7FgEDAjErJBcGBQEDBQEAAQNKAAEJCAcEBAABAGEAAwMCXQYFAgICIgNMIyMjMyMzERIRHSMqIyIKCBwrARQGIyInNRYzMjU0LgEnLgE1NDYzMhcHJiMiBhUUHgEXHgEBAyMXESMRMxsBMxEjETcjAwJIlXyRSmp3lBc2VXhRjm59XCJkUzxLEitfgVABpskIBne8w8u0fwYI0wOsYm0hbChkISghHyxbTFZpJ2MlLigdJBwkMlr+7AIvgf5SAtH90QIv/S8BpIn90wACACUC5QWFBbYABwAYADpANxYQCQMAAQFKAwEBAQJdBgUCAgIiSwkIBwQEAAACXQYFAgICIgBMCAgIGAgYERIRFRERERAKCBwrASMRIzUhFSMBAyMXESMRMxsBMxEjETcjAwFxe9ECH9MCWMkIBne7xMu0fwYI0wLlAmdqav2ZAi+B/lIC0f3RAi/9LwGkif3TAAAAAQBQAAAF9AXNAB8ANUAyGgYCAQIBSgYBAAADXwADAypLBAECAgFdBQEBASMBTAEAGRgXFhEPCgkIBwAfAR8HCBQrASICFRQSFxUhNSEmAjUQACEgABEUAgchFSE1NhI1NAIDIe76rbT9tgFsl6ABYgE6ATsBYp6XAWv9trep+QU1/v/94f6zhIWYdgFeywE2AWD+pf7Hz/6meJiFhgFO3vwBAgACAGb/3QSLBEgAFwAfAEZAQx4ZAgUEFRQOAwMCAkoHAQUAAgMFAmUABAQBXwABASVLAAMDAF8GAQAAKwBMGBgBABgfGB8dGxIQDQwJBwAXARcICBQrBSImAjU0EjYzMhYSFSERHgEzMjY3Fw4BExEuASMiBxECeZ3xhYr0lZjzh/zFMaZSg7dRSGLZkzKjWK16I5MBBZ2rAP+Mjv79pf6cNUZpgSmbfAKLARU1QnX+6QAAAP//AEf/7AXzBbYQJwEUAlwAABAmAHv7ABEHARoDYP2zAAmxAgO4/bOwMysA//8AIP/sBggFyRAnARQCogAAECcBGgN1/bMRBgB1/wAACbEBA7j9s7AzKwD//wBH/+wGBAW2ECcBFAKcAAAQJgEXDAARBwEaA3H9swAJsQIDuP2zsDMrAP//AGr/7AYABbYQJwEUAkYAABAnARoDbf2zEQYBGTEAAAmxAQO4/bOwMysAAAIAZv/sBDUFxwAaACgAP0A8FQECAxQBAQIfDgIEBQNKAAEABQQBBWcAAgIDXwADAypLBgEEBABfAAAAKwBMHBsjIRsoHCglJCUjBwgYKwEQAgQjIiY1NBI2MzIWFzcQISIGBzU+ATMyEgEyNhI3LgEjIg4BFRQWBDWn/uytrLuI6JdhkisE/uY+kDAvm0rS2P2iX6Z4FhmAUGWlZWUDpv76/jXpycCpATOhXUtaAZUsIZ8XJf7s+8aQAQOWYWyE+oB2ggACACcAAARtBbYABQAMACBAHQMAAgECAUoAAAAiSwACAgFeAAEBIwFMFBIRAwgXKzcBMwEVIQEGBwEhASYnAc+mAdH7ugIhPSj+/ALR/v5EaAVO+rBmBPThefz+AvnKAAABAMn+EAUhBbYABwAhQB4AAAACXQACAiJLBAMCAQEnAUwAAAAHAAcREREFCBcrAREhESMRIREEd/z8qgRY/hAHDfjzB6b4WgABAEz+EATdBbYACwA0QDEDAQEACAICAgEBAQMCA0oAAQEAXQAAACJLAAICA10EAQMDJwNMAAAACwALEhEUBQgXKxM1CQE1IRUhCQEhFUwCd/2ZBED8sAJD/aQDqv4QawOcAzNsl/z8/I2YAAABAGgCjQQpAxcAAwAeQBsAAAEBAFUAAAABXQIBAQABTQAAAAMAAxEDCBUrEzUhFWgDwQKNiooAAAEAJf/yBLwGmAAIACNAIAYBAAEBSgADAgODAAIAAQACAWUAAAAjAEwSEREQBAgYKwUjASM1IRMBMwJvf/7ptAEh6wICiQ4DDof9VAW9AAAAAwB3AZMFLQQMABUAIQAtAENAQCUZEQYEBAUBSgMBAgkGAgUEAgVnBwgCBAAABFcHCAIEBABfAQEABABPIyIXFiknIi0jLR0bFiEXISIkJCIKCBgrARQGIyImJw4BIyImNTQ2MzIXNjMyFgEyNjcuASMiBhUUFgEiBgceATMyNjU0JgUtp4BdmUE8mViDqKiDtXp8uYWi/H1CbTYybUhMZGECoUJtNzNuR0xkZQLPg7lqdGhxrY6Gs9vXr/67W2RhXWlXU2oBeVxiYV5rVFVpAAEADP4UAvgGFAAUADdANAIBAQAOAwIDAQ0BAgMDSgABAQBfBAEAACRLAAMDAl8AAgInAkwBABEPDAoGBAAUARQFCBQrATIXFSYjIhURFAYjIic1FjMyNREQAn1PLDE+sKWjSjs9OrYGFBCJFvP64bC7E4cW8wUfAWoAAAACAGIBhwQtBB8AFwAvAGJAXxwBBgUoGwIHBAQBAgEQAQMABEoPAQEBSScBBUgDAQNHAAYABwEGB2cAAQgBAAMBAGcAAgADAgNjCQEEBAVfAAUFJQRMGRgBACspJSMfHRgvGS8TEQ0LBwUAFwEXCggUKwEiBgc1NjMyFhceATMyNjcVBiMiJicuAQMiBgc1NjMyFhceATMyNjcVBiMiJicuAQFQNn85bJRDcFhNWy01gDZlmUNvWElbMTmANWqWRXRSRV8xN4EzZJpFdk9UVQIAQDmWbhwlIRlCOZdtHSUeGQGWRDWVbSAiHRpCN5ZuICEiGAAAAQBoAKYEKQUCABMANUAyCQgCA0gTEgIARwQBAwUBAgEDAmUGAQEAAAFVBgEBAQBdBwEAAQBNERERExERERAICBwrASE1IRMhNSETFwchFSEDIRUhAycBff7rAVR//i0CE4d9bQEX/qqBAdf96YN9AcGJARCJAR855on+8In+5TcAAAD//wBoAAEEKQTZEiYAHwAAEQcBMQAA/XQACbEBAbj9dLAzKwD//wBoAAEEKQTZEiYAIQAAEQcBMQAA/XQACbEBAbj9dLAzKwAAAgBvAAAEPQXDAAUACQAcQBkJCAcDBAEAAUoAAAAiSwABASMBTBIRAggWKxMBMwkBIwkDbwHCSAHE/jxIAWL+w/7DAT0C3wLk/Rz9IQLhAhP97f3sAAAA//8AHQAABcQGHxAnAEkCtgAAEAYASQAA//8AHQAABBwGHxAmAEkAABAHAEwCtgAA//8AHQAABAwGHxAmAEkAABAHAE8CtgAA//8AHQAABtMGHxAnAEkCsAAAECYASQAAEAcATAVtAAD//wAdAAAGwwYfECcASQKwAAAQJgBJAAAQBwBPBW0AAP//AGn9YQajA2kRBgDZAAAACbEAA7j+M7AzKwD//wBn/WEIBAL/ECcB9QJU/jMRBgH2AAAACbEAA7j+M7AzKwD///+v/X8CEQM2ECcB9f+//lERBgH3AAAACbEAA7j+UbAzKwD///+v/X8DKAI7ECcB9f/q/lERBgH4AAAACbEAA7j+UbAzKwD//wBv/ZoE2gNhEQYA2gAAAAmxAAO4/+KwMysA//8AcP2aBYsDZRBnAfUBh/+vObY33BEGAZQAAAAJsQADuP+vsDMrAP///6/9fwT3AwsQJwH1AR/+UREGAZUAAAAJsQADuP5RsDMrAP///6/9fwV0AwsQJwH1ARz+UREGAZYAAAAJsQADuP5RsDMrAP////v92QLGBMARBgDbAAAACbEAA7gC/rAzKwD////6/dkDrwTAECcB9ACqAv4RBgGgAAAACbEAA7gC/rAzKwD//wBnAAIHOQXKEAYA3QAAAAEAZwAACKYFygAnAB9AHCYgFhULBQBIAwEAAAFfAgEBARUBTCkkMzEEBxgrAQA7ATIdARQrASIDBgUGIyAnJjc2NxcGFxYFBDc2JyYBNwE2DwEFFgaCARe1DEtLDP39SP6Vo8v+qqzKAQFQZUVOcAFYAcvcQQEC/fIlAyQqBxf9X9wB+v67TxlNAUHNTiRhcPeVoCP9dagMEJouKIkBurwBJg8skOfE////rwAAA5oFyhAGAc0AAP///68AAAULBcoQBgHOAAD//wBoAAIHSQaAEAYA3gAAAAIAaAAACGoGgAApAC8AIEAdLCgiFhULBgBIAwEAAAFfAgEBARUBTCkkMzEEBxgrAQA7ATIdARQrASIDBgcGISAnJjU2NxcGFxYFBDc2NzYnJgE3ATYPAQUWAQcBNwE2BhABLdMPS0sN6/0lbOX+kP6ZrMkBUGVFTnMBWAF87iwhERBQ/nklAyQqBxf9X8gB8xP81hgDExkCQv5yThlNATZXR5ZhcPeVoCP9da0JCowaKxYhpgFFvAEmDyyQ56oDIGj+4YABHQkAAv+vAAADnQaAABgAHgAYQBUbBgIBSAABAQBfAAAAFQBMMzsCBxYrEzcBNg8BBQAXFgcGISMiPQE0OwEgNzYnJgEHATcBNiclAyQqBxf9XwG5CARerP6GIUtLIQE2ij0QPAHJE/zWGAMTGQOdvAEmDyyQ5/6P249gsE0ZTnw4MaYEImj+4YABHQkAAAAC/68AAAS+BoAAIwApAB5AGyYiHAsEAEgDAQAAAV8CAQEBFQFMMzQzMQQHGCsBADsBMh0BFCsBIgMGBwYhIyI9ATQ7ASA3NicmATcBNg8BBRYBBwE3ATYCZAEz0QxKShrX9hU2rP6GIUtLIQE2ij4RPP5aJQMkKgcX/V/WAeUT/NYYAxMZAkr+ak4ZTQEtRjewTRlOfDkwpgFevAEmDyyQ57QDKmj+4YABHQn//wBR/m0FLgKNEAYA3wAAAAEAbv3jBikCBwAkADFALggBAQABSh0TEgMASAADAAIDAmMEAQAAAV8AAQEVAUwBABgWDQsHBAAkASMFBxQrJTIdARQrASInFgcCJSYnJgMmNxcGFRAhIDc2NTQDNzYXFhcWMwXeS0sVhikDEGH97tGRxgICZG45AZ8BO3gqdWAaGTAcMaG1TxlNMDpO/jsCAVt9ARjP3CG7mP6Mw0NPQQEjkyI/dD1i//8AUQAABEgG4xAnAg4AiAUYEQYB3AAAAAmxAAG4BRiwMysA////rwAABKAEIRAGAd0AAP///6/92QQsA4cQBgHeAAD///+vAAAEoAQhEAYB3QAA////r/3ZBCwDhxAGAd4AAAAB/68AAAIQAzYAEwAeQBsFAQBIAgEAAAFfAAEBFQFMAgAQDQATAhMDBxQrJzMgJzQnNzYXFgcGBwYrASI9ATQFZwEUAU5vDxRXAwJPcuVqS7SnctiAESqz3pFgik0ZTgAB/68AAAMoAjsAGAAtQCoRAQMAAUoAAQABgwIFAgAAA18EAQMDFQNMAgAVEhANCgcFBAAYAhgGBxQrJzMyPwEzFxY7ATIdARQrASInBisBIj0BNAVk6w4SfRMOwhRKShLSUl7cc0u0p9/cqk4ZTYKCTRlO//8AR/4ZBWoC9RAGALgAAP//AEn96wYKAWgQBgHiAAD///+v/iwCIAM2ECcB8//N/jgRBgFZAAAACbEAArj+OLAzKwD///+v/iwDKAI7ECcB8//i/jgRBgFaAAAACbEAArj+OLAzKwAABABp/fYFHAd2AAkAGQBDAGwAXUBaMAEACWMBAgMrAQgBKgEECARKVwEGSEYiAgRHBwEGCgEJAAYJZQAAAAMCAANnAAIAAQgCAWcLAQgEBAhVCwEICARdBQEECARNaWdfXVFPKyktKCQmJRQSDAcdKwEmNjIWBxYGIiY3BhcWMzI3Njc2JyYjIgcGAQYrAQcSFxYHJAMnIwYnJj0BJy4BPwE1NDc2OwE3EiU2FxYHBgMXMxYVARIXJicmPwE2OwERIyIvASY3EjcGAwYPAQYrARUUDwEXFh0BMxYfARYCRAJumm4CAm6abm8BGBkiIhgXAQEZGCIiGRYCKwE44ARR0zdq/id8JeAhEgaeCwsWng8bD+AZdgHrJREJCdxOB+A5/epE538oBRUpERi+vhgRLBUFMIf7RwQMNhAYvxCHhxC/GBBBDAKMSm9vSktvb0shGRgYFyMhGBkZFv5BOQT+UKksOI0CDiYBIgsN358KMBaf3xwKExkCS5ELJxUvyf47BwYz/H/+0bru/R0UKhEC2hEtFB0BLfjD/pQSDDYRvhgQh4cQGL4BEEEMAAAEAK799gVfB3YACQAZAEYAbwBYQFU4AQAJUwECAz4BCAEkAQQIBEpfAQVIBgEFCgEJAAUJZQAAAAMCAANnAAIAAQgCAWcLAQgEBAhVCwEICARdBwEECARNamhnZVlXKR8pJjcmJRQSDAcdKwEmNjIWBxYGIiY3BhcWMzI3Njc2JyYjIgcGASY3NhMnIwYnJjURNDY7ATcCJyY2FwQTFzMyFxYdARcWBwYPARUGBwYrAQcCJTYTNj8BNjsBNTQ/AScmPQEjIi8BJicCJxYTFg8BBisBETMWHwEWBwICDQJumm4CAm6abm8BGBkiIhgXAQEZGCIiGRb+nGk21FAE4CUQBCUU4AdO3AgaJQHrdRngGBEQnhcFBwueASQKCuAlfP7m50QDDEERF78RhoYRvxcRNgwERvyANwUVLBAYv78YECkVBS0CjEpvb0pLb29LIRkYGBcjIRgZGRb7RzgsqwGuBAEmCQsDTBkgBwHFyS88C5X9uhoSExTfnxYSHQuf3yYPBCb98lC5AS8QDEERvhcRh4cQGL4RNg4QAXG+7P7HHBUtEf0mARAqFB3+9wAAAP//AFL/4gn9CTgQJwIKBoQAABAnAgsEAQAAECcA1wIE//sQJwDAAuIADhAmAdwCABEHAJsIpP/wABqxAgG4//uwMyuxAwGwDrAzK7EGAbj/8LAzKwAFAID+nwm/BcIAFAAYABwANABRAEFAPhQBAwIcGhgWBAEDGxcCAAEDSkY6Ny8mJQYCSA4KAgBHAAIAAwECA2cAAAABXwABARYATE9MQT4qKSAeBAcUKwE2FxYXFgcUBwYFBicmJyY3PgInARcHJyUXBycBAiEiJyYnJjcXAhcWJDc2JwInNzYXExITEic3NhcWAhIWOwEyNzYnJic3NhcWBwYrASInJgkiExsdKigBZ5z++goKRRMFE9/eNH79cJaWlQHTlZWW/XwF/g/Ke50DA2tlfoNYAZ5XIQISHoQvAg4K4A8gjh0EBQ0IP48xiiAPCQ80ZSMWSDNC71PDQjMCiBohJGlnhMmEx1MDC0wtDQZA1tDx/vyVlpaVlZaWAQz9vFx1+8jsIf5noG0EjjZkA2y4WSBD/dH+bAGUAXiOXRM1Vv52/v9dORswTnhzKEn0mMR7XAAA//8ANgRYAjAGpxAHALr+8AAAAAD///+vAAADUganECcArwIMAAAQJwCvAQEAABAmAK8AABAHALr/NgAA//8AAATkAoMHYhAHALv+8AAAAAAAAQDTAAIDhQHiAA0AGUAWAAIAAoMAAAABXQABARUBTBQhIwMHFysBFBcWOwEVIyInJj0BMwGjWFjWW7jfjY3QAdBrWFmxh4asJQAA//8AHf4RAfwAQxAHALz+8AAAAAD////7BQsB2gY1EAcAvf7wAAAAAP///68AAANSBjUQJwCvAgwAABAnAK8BAQAAECYArwAAEAcAvf98AAD//wAhBNMCCAb/EAcAvv7wAAAAAP///68AAANSBv8QJwCvAgwAABAnAK8BAQAAECYArwAAEAcAvv9eAAD//wAo/q4CB//YEAcAv/7wAAAAAP///6/+YgNSALQQJwCvAgwAABAnAK8BAQAAECYArwAAEQcAv/9W/7QACbEDAbj/tLAzKwD////WBSACSgbdEAcAwP7wAAAAAP///68AAANSBtcQJwCvAgwAABAnAK8BAQAAECYArwAAEQcAwP9H//oACbEDAbj/+rAzKwD//wDZBf4CmwfBEAcAwf7wAAAAAP///68AAANSB7QQJwCvAgwAABAnAK8BAQAAECYArwAAEQcAwf69//MACbEDArj/87AzKwD//wBpABcDFgMREAYAlQAA////1//yApMGsREGAJYAAAAJsQABuP//sDMrAP///9gAAAKUBuYQJgINAAARBwDC/1L/ugAJsQEBuP+6sDMrAP//ACn/8gHPCAoRBgCXAAAACbEAAbj//7AzKwD//wAcAAACkwgQECYCDQAAEQcA2P9j/sYACbEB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Al4APQRqAFYEkwBoAfYAPwKTAFQCpADIAvAAFASTAGYEkwC8BJMAZASTAF4EkwArBJMAhQSTAHUEkwBeBJMAaASTAGoCpADIAiEAPwSTAGgEkwB3BJMAaANvABsHMQB5BRAAAAUvAMkFDAB9BdUAyQRzAMkEIQDJBdMAfQXnAMkCOwDJAiP/YATpAMkEJwDJBzkAyQYIAMkGOwB9BNEAyQY7AH0E8gDJBGQAagRtABIF0wC6BMMAAAdoABsEngAIBHsAAASRAFICogCmAvAAFwKiADMEVgAxA5b//ASeAYkEcwBeBOcAsAPPAHME5wBzBH0AcwK2AB0EYgAnBOkAsAIGAKICBv+RBDMAsAIGALAHcQCwBOkAsATVAHME5wCwBOcAcwNEALAD0QBqAtMAHwTpAKQEAgAABjkAFwQxACcECAACA74AUgMIAD0EaAHuAwgASASTAGgCJgAAAiMAmASTAL4EkwA/BJMAewSTAB8EaAHuBCEAewSeATUGqABkAtUARgUkAJoEkwBoApMAVAaoAGQEAP/6A20AfwSTAGgCxwAxAscAIQSeAYkE9ACwBT0AcQIhAJgB0QAlAscATAMAAEIFJACfBj0ASwY9AC4GPQAaA28AMwFcABkEvAEMBLwBDASyAS0EvAElAgYAogSeAW8BkwAlBLwBCASeAOcCqgB1AAD9CAAA++UAAP07BJ4B/ALsALcAAAFvAuwAtwQAAJYDewBpAmH/2AIOACkDNwAsAeQAFwXCAEcB5ACWBxEAaANpAG0HEQBoBxEAaAU3AG8FNwBvBTcAbwQHACgEBwAoAwr/+wMK//sJLgBqCS4AagpFAGkKRQBpBkgAagZIAGoFBQBpBQUAaQD1/7AG1ABnBXoAbAdgAGgFXwBqBFwAYwWCAFEDaQBtAzcALAXCAEcFwgBHAAABRgAAARAAAAEtAAABCwAAATEAAAE4AAAA5gAAAekAAACGAAABuAAAAbgAAAFaBcEBkQOcAPEDAwBzBBUAcwTdAHMDtwBhBJwAVAUuAH8EkwBQBJMAUAQUAHIEggCWA6oAPwIvAEIGxgDaBxEAaAV6AGwAAAKsAyIAuQcqAGkFNwBvAwr/+wbUAGcHbgBnB3oAaAVzAFEE0v+wA2kAaAPgAF0DNwAsBcIARwNpAG0DnADxAwMAcwQVAHME3QBzBHQAcwSyAG4EBwBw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/9cALwA8/8MALwED/1wALwEH/1wAMgAP/64AMgAk/9cAMgA3/8MAMgA5/+wAMgA6/+wAMgA7/9cAMgA8/+wAMgA9/+wAMgEE/64AMgEI/64AMwAP/vYAMwAk/5oAMwA7/9cAMwA9/+wAMwEE/vYAMwEI/vYANAAP/64ANAAk/9cANAA3/8MANAA5/+wANAA6/+wANAA7/9cANAA8/+wANAA9/+wANAEE/64ANAEI/64ANwAP/4UANwAQ/64ANwAiACkANwAk/3EANwAm/9cANwAq/9cANwAy/9cANwA0/9cANwA3ACkANwBE/1wANwBG/3EANwBH/3EANwBI/3EANwBK/3EANwBQ/5oANwBR/5oANwBS/3EANwBT/5oANwBU/3EANwBV/5oANwBW/4UANwBY/5oANwBZ/9cANwBa/9cANwBb/9cANwBc/9cANwBd/64ANwD+/64ANwD//64ANwEA/64ANwEE/4UANwEI/4UAOAAP/9cAOAAk/+wAOAEE/9cAOAEI/9cAOQAP/5oAOQAiACkAOQAk/64AOQAm/+wAOQAq/+wAOQAy/+wAOQA0/+wAOQBE/9cAOQBG/9cAOQBH/9cAOQBI/9cAOQBK/+wAOQBQ/+wAOQBR/+wAOQBS/9cAOQBT/+wAOQBU/9cAOQBV/+wAOQBW/+wAOQBY/+wAOQEE/5oAOQEI/5oAOgAP/5oAOgAiACkAOgAk/64AOgAm/+wAOgAq/+wAOgAy/+wAOgA0/+wAOgBE/9cAOgBG/9cAOgBH/9cAOgBI/9cAOgBK/+wAOgBQ/+wAOgBR/+wAOgBS/9cAOgBT/+wAOgBU/9cAOgBV/+wAOgBW/+wAOgBY/+wAOgEE/5oAOgEI/5oAOwAm/9cAOwAq/9cAOwAy/9cAOwA0/9cAPAAP/4UAPAAiACkAPAAk/4UAPAAm/9cAPAAq/9cAPAAy/9cAPAA0/9cAPABE/5oAPABG/5oAPABH/5oAPABI/5oAPABK/9cAPABQ/8MAPABR/8MAPABS/5oAPABT/8MAPABU/5oAPABV/8MAPABW/64APABY/8MAPABd/9cAPAEE/4UAPAEI/4UAPQAm/+wAPQAq/+wAPQAy/+wAPQA0/+wAPgAtALgARAAF/+wARAAK/+wARAED/+wARAEH/+wARQAF/+wARQAK/+wARQBZ/9cARQBa/9cARQBb/9cARQBc/9cARQBd/+wARQED/+wARQEH/+wARgAFACkARgAKACkARgEDACkARgEHACkASAAF/+wASAAK/+wASABZ/9cASABa/9cASABb/9cASABc/9cASABd/+wASAED/+wASAEH/+wASQAFAHsASQAKAHsASQEDAHsASQEHAHsASwAF/+wASwAK/+wASwED/+wASwEH/+wATgBG/9cATgBH/9cATgBI/9cATgBS/9cATgBU/9cAUAAF/+wAUAAK/+wAUAED/+wAUAEH/+wAUQAF/+wAUQAK/+wAUQED/+wAUQEH/+wAUgAF/+wAUgAK/+wAUgBZ/9cAUgBa/9cAUgBb/9cAUgBc/9cAUgBd/+wAUgED/+wAUgEH/+wAUwAF/+wAUwAK/+wAUwBZ/9cAUwBa/9cAUwBb/9cAUwBc/9cAUwBd/+wAUwED/+wAUwEH/+wAVQAFAFIAVQAKAFIAVQBE/9cAVQBG/9cAVQBH/9cAVQBI/9cAVQBK/+wAVQBS/9cAVQBU/9cAVQEDAFIAVQEHAFIAVwAFACkAVwAKACkAVwEDACkAVwEHACkAWQAFAFIAWQAKAFIAWQAP/64AWQAiACkAWQEDAFIAWQEE/64AWQEHAFIAWQEI/64AWgAFAFIAWgAKAFIAWgAP/64AWgAiACkAWgEDAFIAWgEE/64AWgEHAFIAWgEI/64AWwBG/9cAWwBH/9cAWwBI/9cAWwBS/9cAWwBU/9cAXAAFAFIAXAAKAFIAXAAP/64AXAAiACkAXAEDAFIAXAEE/64AXAEHAFIAXAEI/64AXgAtALgA/gA3/64A/wA3/64BAAA3/64BAgAk/3EBAgA3ACkBAgA5ACkBAgA6ACkBAgA8ABQBAgBE/64BAgBG/4UBAgBH/4UBAgBI/4UBAgBK/8MBAgBQ/8MBAgBR/8MBAgBS/4UBAgBT/8MBAgBU/4UBAgBV/8MBAgBW/8MBAgBY/8MBAwAk/3EBAwA3ACkBAwA5ACkBAwA6ACkBAwA8ABQBAwBE/64BAwBG/4UBAwBH/4UBAwBI/4UBAwBK/8MBAwBQ/8MBAwBR/8MBAwBS/4UBAwBT/8MBAwBU/4UBAwBV/8MBAwBW/8MBAwBY/8MBBAAm/5oBBAAq/5oBBAAy/5oBBAA0/5oBBAA3/3EBBAA4/9cBBAA5/4UBBAA6/4UBBAA8/4UBBgAk/3EBBgA3ACkBBgA5ACkBBgA6ACkBBgA8ABQBBgBE/64BBgBG/4UBBgBH/4UBBgBI/4UBBgBK/8MBBgBQ/8MBBgBR/8MBBgBS/4UBBgBT/8MBBgBU/4UBBgBV/8MBBgBW/8MBBgBY/8MBCAAm/5oBCAAq/5oBCAAy/5oBCAA0/5oBCAA3/3EBCAA4/9cBCAA5/4UBCAA6/4UBCAA8/4UBOwAFAHsBOwAKAHsBOwEDAHsBOwEHAHsAAAAAACQAJAAkACQAYgCKAOoBUgHAAjoCVgJ8AqQC2gMGAywDSANkA4ADvgPkBCQEfgS8BQwFZgWMBfAGTAZ8BrIGygb2Bw4HZgfwCCwIfgjECPwJKglQCaIJygnkChIKPApaCpQKwgsECzgLiAvMDBwMPAxuDJYM2A0GDSwNWA16DZYNuA3iDgAOJg6CDtQPGA9mD7gP9hB8ELgQ5BEqEWARdhHEEfoSOBKOEuATFhNkE6oT4hQOFFYUhhTAFOwVLhVGFYgV0hXSFfwWRBaWFvIXNhdaF84YCBiOGOAZIhlGGU4Z0hnwGiwaPhp+GtIa+Bs0G2YbiBvCG+gcHhxYHG4chByaHPIc+h0oHVYddB2oHc4eCh4+HoIeuh72Hy4fZh+MH7Yf3iAkIGIgyCEGIRghKiE8IU4hYiGYIaohvCHOIeAh8iJeInAipiK4IuYi+CNyI4Qj9iQIJGQkdiTiJPQlEiUkJTYlqiXsJkQmViaMJuonQidUJ24n8CgKKBwoeiiMKPopLileKW4pfiniKgoqHCo6Knwq1CskK2QriCu2K+IsIiyALJIsxCzsLSgtii2cLdAt4i30LgYubC60LwovTC9UL2YvoC+yL7ovwi/KL9Iv2i/iMDIwiDDYMOAw6DDwMPAw8DDwMPAw8DDwMPAw8DDwMPAw8DDwMPAw8DEMMSgxMDFaMXoxnDGkMcQx+DIuMj4ybDKuMtAzFDMUM6gzsDO4M9Iz7DQyNE40hDTCNRQ1ajWQNfI2SDaANrg3HDeKN/I4YDjQOSg5jjn8OkY6mDryOwg7Hjs0O0o7rDvcPAA8NjxSPHo84j0gPZo93D3uPgA+AD4sPjg+RD5QPmA+cD5+PpA+oj60PsI+1j7oPvo/CD8aPyI/dj9+P4Y/jj/yQDhAjkCWQOpA/EEEQQxBFEEcQUxBhkGOQZZBqEG6QpBDaEOSRD5ESERcRGZEjESWRKBEtES+RNJE3ET2RQBFGkUkRT5FRkVURWZFdEWGRZRFpkW0RcZF2EXqRfxGDkYWRlBGXkZwRoJGlEaiRrRGwkbURuZG+EcGRxhHKkc8R0pHXEduR4BHiEgKSFpIvkjMSN5I8EkCSQpJUklgSXJJeknASc5J4EnoSmZKxEsoSzZLSEtaS2xLdEv8TFxMzkzcTO5NAE0STRpNik3kTlBOXk5wToJOlE6cTw5PXk+oT7ZPyE/aT+xP+lAMUB5QMFA+UFBQYlB0UHxRClFEUY5RllHoUiRSaFJwUtxTRFO6U8hT2lPsU/5UBlRcVMZVIlUqVYhVkFXiVfBWAlYQVh5WMFZCVlRWZlZ4VopW0lckVyRYhFjqWQhZOlmAWcZaFFocWiRanFryW1xbxlvOW9Zb7Fv0XApcIlw4XE5cZlx8XJhctFzGXQBdQl1SXY5d1wABAAACDwCKABYAogAHAAIAegCMAIsAAAEyDW0ABgADAAAAGAEmAAEAAAAAAAAAvQAAAAEAAAAAAAEABQC9AAEAAAAAAAIABwDCAAEAAAAAAAMADgDJAAEAAAAAAAQABQDXAAEAAAAAAAUAFADcAAEAAAAAAAYABQDwAAEAAAAAAAgALwD1AAEAAAAAAA0AVwEkAAEAAAAAAA4AHgF7AAEAAAAAABAABQGZAAEAAAAAABEABwGeAAMAAQQJAAABegGlAAMAAQQJAAEACgMfAAMAAQQJAAIADgMpAAMAAQQJAAMAHAM3AAMAAQQJAAQACgNTAAMAAQQJAAUAKANdAAMAAQQJAAYACgOFAAMAAQQJAAgAXgOPAAMAAQQJAA0ArgPtAAMAAQQJAA4APASbAAMAAQQJABAACgTXAAMAAQQJABEADgThQ29weXJpZ2h0IChjKSAyMDE2IGJ5IFNhYmVyIFJhc3Rpa2VyZGFyLiBBbGwgUmlnaHRzIFJlc2VydmVkLgpCYXNlZCBvbiBEZWphVnUgZm9udC4KTm9uLUFyYWJpYyhMYXRpbikgZ2x5cGhzIGFuZCBkYXRhIGFyZSBpbXBvcnRlZCBmcm9tIE9wZW4gU2FucyBmb250IHVuZGVyIHRoZSBBcGFjaGUgTGljZW5zZSwgVmVyc2lvbiAyLjAuU2FoZWxSZWd1bGFyU2FoZWwgUmVndWxhciBTYWhlbFZlcnNpb24gMS4wLjAtYWxwaGE5U2FoZWxTYWJlciBSYXN0aWtlcmRhciAoc2FiZXIucmFzdGlrZXJkYXJAZ21haWwuY29tKVNJTCBPcGVuIEZvbnQgTGljZW5zZSAxLjEKQ29weXJpZ2h0IChjKSAyMDE2IGJ5IFNhYmVyIFJhc3Rpa2VyZGFyLiBBbGwgUmlnaHRzIFJlc2VydmVkLmh0dHA6Ly9zY3JpcHRzLnNpbC5vcmcvT0ZMX3dlYlNhaGVsUmVndWxhcgBDAG8AcAB5AHIAaQBnAGgAdAAgACgAYwApACAAMgAwADEANgAgAGIAeQAgAFMAYQBiAGUAcgAgAFIAYQBzAHQAaQBrAGUAcgBkAGEAcgAuACAAQQBsAGwAIABSAGkAZwBoAHQAcwAgAFIAZQBzAGUAcgB2AGUAZAAuAAoAQgBhAHMAZQBkACAAbwBuACAARABlAGoAYQBWAHUAIABmAG8AbgB0AC4ACgBOAG8AbgAtAEEAcgBhAGIAaQBjACgATABhAHQAaQBuACkAIABnAGwAeQBwAGgAcwAgAGEAbgBkACAAZABhAHQAYQAgAGEAcgBlACAAaQBtAHAAbwByAHQAZQBkACAAZgByAG8AbQAgAE8AcABlAG4AIABTAGEAbgBzACAAZgBvAG4AdAAgAHUAbgBkAGUAcgAgAHQAaABlACAAQQBwAGEAYwBoAGUAIABMAGkAYwBlAG4AcwBlACwAIABWAGUAcgBzAGkAbwBuACAAMgAuADAALgBTAGEAaABlAGwAUgBlAGcAdQBsAGEAcgBTAGEAaABlAGwAIABSAGUAZwB1AGwAYQByACAAUwBhAGgAZQBsAFYAZQByAHMAaQBvAG4AIAAxAC4AMAAuADAALQBhAGwAcABoAGEAOQBTAGEAaABlAGwAUwBhAGIAZQByACAAUgBhAHMAdABpAGsAZQByAGQAYQByACAAKABzAGEAYgBlAHIALgByAGEAcwB0AGkAawBlAHIAZABhAHIAQABnAG0AYQBpAGwALgBjAG8AbQApAFMASQBMACAATwBwAGUAbgAgAEYAbwBuAHQAIABMAGkAYwBlAG4AcwBlACAAMQAuADEACgBDAG8AcAB5AHIAaQBnAGgAdAAgACgAYwApACAAMgAwADEANgAgAGIAeQAgAFMAYQBiAGUAcgAgAFIAYQBzAHQAaQBrAGUAcgBkAGEAcgAuACAAQQBsAGwAIABSAGkAZwBoAHQAcwAgAFIAZQBzAGUAcgB2AGUAZAAuAGgAdAB0AHAAOgAvAC8AcwBjAHIAaQBwAHQAcwAuAHMAaQBsAC4AbwByAGcALwBPAEYATABfAHcAZQBiAFMAYQBoAGUAbABSAGUAZwB1AGwAYQByAAAAAAIAAAAAAAD92gBkAAAAAAAAAAAAAAAAAAAAAAAAAAACDwAAAAEAAgADAAQABQAGAAcACAAJAAoACwAMAA0ADgAPABAAEQASABMAFAAVABYAFwAYABkAGgAbABwAHQAeAB8AIAAhACIAIwAkACUAJgAnACgAKQAqACsALAAtAC4ALwAwADEAMgAzADQANQA2ADcAOAA5ADoAOwA8AD0APgA/AEAAQQBCAEMARABFAEYARwBIAEkASgBLAEwATQBOAE8AUABRAFIAUwBUAFUAVgBXAFgAWQBaAFsAXABdAF4AXwBgAGEBAgCjAIQAhQC9AJYA6ACGAI4AiwCdAKkApAEDAIoBBACDAJMA8gDzAI0AlwCIAMMA3gDxAJ4AqgD1APQA9gCiAQUA2ADhANoA2wDcAN0A4ADZAN8BBgEHAQgBCQEKAQsBDAENAQ4BDwEQAREBEgETARQBFQEWARcBGAEZARoBGwEcAR0BHgEfASABIQEiASMBJAElASYBJwEoASkBKgErASwBLQEuAS8BMAExATIBMwE0ATUBNgE3ATgBOQE6ATsBPAE9AT4BPwFAAUEBQgFDAUQBRQFGAUcBSAFJAUoBSwFMAU0BTgFPAVABUQFSAVMBVAFVAVYBVwFYAVkBWgFbAVwBXQFeAV8BYAFhAWIBYwFkAWUBZgFnAWgBaQFqAWsBbAFtAW4BbwFwAXEBcgFzAXQBdQF2AXcAsgCzAXgBeQC2ALcAxAF6ALQAtQDFAIIAwgCHAKsBewDGAXwBfQC+AL8BfgC8AX8BgAGBAYIBgwGEAYUBhgD3AYcBiAGJAYoBiwGMAY0BjgCMAJ8BjwGQAZEBkgGTAJgAqACaAJkA7wClAJIAnACnAI8AlACVAZQAuQGVAZYBlwGYAZkBmgGbAZwBnQGeAZ8BoAGhAaIBowGkAaUBpgGnAagBqQGqAasBrAGtAa4BrwGwAbEBsgGzAbQBtQG2AbcBuAG5AboBuwG8Ab0BvgG/AcABwQHCAcMBxAHFAcYBxwHIAckBygHLAcwBzQHOAc8B0AHRAdIB0wHUAdUB1gHXAdgB2QHaAdsB3AHdAd4B3wHgAeEB4gHjAeQB5QHmAecB6AHpAeoB6wHsAe0B7gHvAfAB8QHyAfMB9AH1AfYB9wH4AfkB+gH7AfwB/QH+Af8CAAIBAgICAwIEAgUCBgIHAggCCQIKAgsCDAINAg4CDwIQAhECEgITAhQCFQIWAhcCGAIZAhoCGwIcAh0CHgIfAiACIQIiAiMCJAIlAiYCJwIoAikCKgIrAiwCLQIuAi8CMAIxAjICMwI0AjUCNgI3AjgCOQI6AjsCPAI9Aj4CPwJAAkECQgJDAkQCRQJGAkcCSAJJAkoCSwJMAk0CTgJPAlACUQJSAlMCVAJVAlYCVwJYAlkCWgJbAlwCXQJeAl8CYAJhAmICYwJkAmUCZgJnAmgHdW5pMDBBMAd1bmkwMEFECW92ZXJzY29yZQd1bmkwMkJDB3VuaTAyRjMEaG9vawd1bmkwMzBGCGRvdGJlbG93BXRvbm9zCWFmaWk1NzM4OAd1bmkwNjE1B3VuaTA2MUIHdW5pMDYxRgd1bmkwNjIxB3VuaTA2MjIHdW5pMDYyMwlhZmlpNTc0MTIHdW5pMDYyNQlhZmlpNTc0MTQHdW5pMDYyNwd1bmkwNjI4B3VuaTA2MjkHdW5pMDYyQQd1bmkwNjJCB3VuaTA2MkMHdW5pMDYyRAd1bmkwNjJFB3VuaTA2MkYHdW5pMDYzMAd1bmkwNjMxB3VuaTA2MzIHdW5pMDYzMwd1bmkwNjM0B3VuaTA2MzUHdW5pMDYzNgd1bmkwNjM3B3VuaTA2MzgHdW5pMDYzOQd1bmkwNjNBCWFmaWk1NzQ0MAd1bmkwNjQxB3VuaTA2NDIHdW5pMDY0Mwd1bmkwNjQ0B3VuaTA2NDUHdW5pMDY0Ngd1bmkwNjQ3B3VuaTA2NDgHdW5pMDY0OQd1bmkwNjRBB3VuaTA2NEIHdW5pMDY0Qwd1bmkwNjREB3VuaTA2NEUHdW5pMDY0Rgd1bmkwNjUwB3VuaTA2NTEHdW5pMDY1Mgd1bmkwNjUzB3VuaTA2NTQHdW5pMDY1NQd1bmkwNjU3B3VuaTA2NUEJYWZpaTU3MzkyCWFmaWk1NzM5MwlhZmlpNTczOTQJYWZpaTU3Mzk1CWFmaWk1NzM5NglhZmlpNTczOTcJYWZpaTU3Mzk4CWFmaWk1NzM5OQlhZmlpNTc0MDAJYWZpaTU3NDAxCWFmaWk1NzM4MQd1bmkwNjZCB3VuaTA2NkMJYWZpaTYzMTY3B3VuaTA2NkUHdW5pMDY2Rgd1bmkwNjcwB3VuaTA2NzQJYWZpaTU3NTA2CWFmaWk1NzUwNwlhZmlpNTc1MDgHdW5pMDZBMQd1bmkwNkE5CWFmaWk1NzUwOQlhZmlpNTc1MTQHdW5pMDZCRQd1bmkwNkMwB3VuaTA2QzEHdW5pMDZDQQd1bmkwNkNDCWFmaWk1NzUzNAd1bmkwNkYwB3VuaTA2RjEHdW5pMDZGMgd1bmkwNkYzB3VuaTA2RjQHdW5pMDZGNQd1bmkwNkY2B3VuaTA2RjcHdW5pMDZGOAd1bmkwNkY5B3VuaTIwMDAHdW5pMjAwMQd1bmkyMDAyB3VuaTIwMDMHdW5pMjAwNAd1bmkyMDA1B3VuaTIwMDYHdW5pMjAwNwd1bmkyMDA4B3VuaTIwMDkHdW5pMjAwQQd1bmkyMDBCCWFmaWk2MTY2NAdhZmlpMzAxCWFmaWkwMDIwOA11bmRlcnNjb3JlZGJsDXF1b3RlcmV2ZXJzZWQHdW5pMjAyRgZtaW51dGUGc2Vjb25kCWV4Y2xhbWRibAx6ZXJvc3VwZXJpb3IMZm91cnN1cGVyaW9yDGZpdmVzdXBlcmlvcgtzaXhzdXBlcmlvcg1zZXZlbnN1cGVyaW9yDWVpZ2h0c3VwZXJpb3IMbmluZXN1cGVyaW9yCW5zdXBlcmlvcglhZmlpMDg5NDEGcGVzZXRhB3VuaTIwQUIERXVybwlhZmlpNjEyNDgJYWZpaTYxMjg5CWFmaWk2MTM1Mgd1bmkyMTIwCWVzdGltYXRlZAlvbmVlaWdodGgMdGhyZWVlaWdodGhzC2ZpdmVlaWdodGhzDHNldmVuZWlnaHRocwRudWxsAmZmB3VuaUZCMDEHdW5pRkIwMgd1bmlGQjAzB3VuaUZCMDQHdW5pRkI1Ngd1bmlGQjU3B3VuaUZCNTgHdW5pRkI1OQd1bmlGQjdBB3VuaUZCN0IHdW5pRkI3Qwd1bmlGQjdEB3VuaUZCOEEHdW5pRkI4Qgd1bmlGQjhFB3VuaUZCOEYHdW5pRkI5MAd1bmlGQjkxB3VuaUZCOTIHdW5pRkI5Mwd1bmlGQjk0B3VuaUZCOTUHdW5pRkI5RQd1bmlGQjlGDHVuaUZCQTUuZmluYQd1bmlGQkFBB3VuaUZCQUIHdW5pRkJBQwd1bmlGQkFEB3VuaUZCRTgHdW5pRkJFOQd1bmlGQkZDB3VuaUZCRkQHdW5pRkJGRQd1bmlGQkZGB3VuaUZEM0UHdW5pRkQzRgd1bmlGREYyB3VuaUZERkMHdW5pRkU3MAd1bmlGRTcxB3VuaUZFNzIHdW5pRkU3Mwd1bmlGRTc0B3VuaUZFNzYHdW5pRkU3Nwd1bmlGRTc4B3VuaUZFNzkHdW5pRkU3QQd1bmlGRTdCB3VuaUZFN0MHdW5pRkU3RAd1bmlGRTdFB3VuaUZFN0YHdW5pRkU4MAd1bmlGRTgxB3VuaUZFODIHdW5pRkU4Mwd1bmlGRTg0B3VuaUZFODUHdW5pRkU4Ngd1bmlGRTg3B3VuaUZFODgHdW5pRkU4OQd1bmlGRThBB3VuaUZFOEIHdW5pRkU4Qwd1bmlGRThEB3VuaUZFOEUHdW5pRkU4Rgd1bmlGRTkwB3VuaUZFOTEHdW5pRkU5Mgd1bmlGRTkzB3VuaUZFOTQHdW5pRkU5NQd1bmlGRTk2B3VuaUZFOTcHdW5pRkU5OAd1bmlGRTk5B3VuaUZFOUEHdW5pRkU5Qgd1bmlGRTlDB3VuaUZFOUQHdW5pRkU5RQd1bmlGRTlGB3VuaUZFQTAHdW5pRkVBMQd1bmlGRUEyB3VuaUZFQTMHdW5pRkVBNAd1bmlGRUE1B3VuaUZFQTYHdW5pRkVBNwd1bmlGRUE4B3VuaUZFQTkHdW5pRkVBQQd1bmlGRUFCB3VuaUZFQUMHdW5pRkVBRAd1bmlGRUFFB3VuaUZFQUYHdW5pRkVCMAd1bmlGRUIxB3VuaUZFQjIHdW5pRkVCMwd1bmlGRUI0B3VuaUZFQjUHdW5pRkVCNgd1bmlGRUI3B3VuaUZFQjgHdW5pRkVCOQd1bmlGRUJBB3VuaUZFQkIHdW5pRkVCQwd1bmlGRUJEB3VuaUZFQkUHdW5pRkVCRgd1bmlGRUMwB3VuaUZFQzEHdW5pRkVDMgd1bmlGRUMzB3VuaUZFQzQHdW5pRkVDNQd1bmlGRUM2B3VuaUZFQzcHdW5pRkVDOAd1bmlGRUM5B3VuaUZFQ0EHdW5pRkVDQgd1bmlGRUNDB3VuaUZFQ0QHdW5pRkVDRQd1bmlGRUNGB3VuaUZFRDAHdW5pRkVEMQd1bmlGRUQyB3VuaUZFRDMHdW5pRkVENAd1bmlGRUQ1B3VuaUZFRDYHdW5pRkVENwd1bmlGRUQ4B3VuaUZFRDkHdW5pRkVEQQd1bmlGRURCB3VuaUZFREMHdW5pRkVERAd1bmlGRURFB3VuaUZFREYHdW5pRkVFMAd1bmlGRUUxB3VuaUZFRTIHdW5pRkVFMwd1bmlGRUU0B3VuaUZFRTUHdW5pRkVFNgd1bmlGRUU3B3VuaUZFRTgHdW5pRkVFOQd1bmlGRUVBB3VuaUZFRUIHdW5pRkVFQwd1bmlGRUVEB3VuaUZFRUUHdW5pRkVFRgd1bmlGRUYwB3VuaUZFRjEHdW5pRkVGMgd1bmlGRUYzB3VuaUZFRjQHdW5pRkVGNQd1bmlGRUY2B3VuaUZFRjcHdW5pRkVGOAd1bmlGRUY5B3VuaUZFRkEHdW5pRkVGQgd1bmlGRUZDB3VuaUZFRkYHdW5pRkZGQwd1bmlGRkZECmFyYWJpY19kb3QMYXJhYmljXzJkb3RzDGFyYWJpY18zZG90cw5hcmFiaWNfM2RvdHNfYQx1bmkwNjZFLmZpbmEMdW5pMDY2RS5pbml0DHVuaTA2NkUubWVkaQx1bmkwNkExLmZpbmEMdW5pMDZBMS5pbml0DHVuaTA2QTEubWVkaQx1bmkwNjZGLmZpbmEMdW5pMDY2Ri5pbml0DHVuaTA2NkYubWVkaQ5hcmFiaWNfZ2FmX2Jhcgx1bmkwNkQ1LmZpbmELdW5pMDY1MTA2NEILdW5pMDY1MTA2NEMLdW5pMDY0QjA2NTELdW5pMDY1MTA2NEULdW5pMDY1MTA2NEYLdW5pMDY0RTA2NTELdW5pMDY1NDA2NEULdW5pMDY1NDA2NEYMdW5pMDZDQS5maW5hCk5hbWVNZS4zMDMKTmFtZU1lLjMwNApOYW1lTWUuMzA1Ck5hbWVNZS4zMDYMTmFtZU1lLjY1NTY3AAAAAQAB//8ADwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJUAlQCwALAF5AABAAAJLvtQBeQAAQAACS77UACsAKwAjACMBbYAAAX5BEgAAP4UCS77UAXN/+wF+QRc/+z+FAku+1AAiQCJAHgAeAW2AkoJLvtQBckCOQku+1CwACwgsABVWEVZICBLuAAOUUuwBlNaWLA0G7Ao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E7A1Ki2wSiywNyotsEsssAAWRSMgLiBGiiNhOLEuARQrLbBMLLAII0KwSystsE0ssgAARCstsE4ssgABRCstsE8ssgEARCstsFAssgEBRCstsFEssgAARSstsFIssgABRSstsFMssgEARSstsFQssgEBRSstsFUsswAAAEErLbBWLLMAAQBBKy2wVyyzAQAAQSstsFgsswEBAEErLbBZLLMAAAFBKy2wWiyzAAEBQSstsFssswEAAUErLbBcLLMBAQFBKy2wXSyyAABDKy2wXiyyAAFDKy2wXyyyAQBDKy2wYCyyAQFDKy2wYSyyAABGKy2wYiyyAAFGKy2wYyyyAQBGKy2wZCyyAQFGKy2wZSyzAAAAQistsGYsswABAEIrLbBnLLMBAABCKy2waCyzAQEAQistsGksswAAAUIrLbBqLLMAAQFCKy2wayyzAQABQistsGwsswEBAUIrLbBtLLEAOisusS4BFCstsG4ssQA6K7A+Ky2wbyyxADorsD8rLbBwLLAAFrEAOiuwQCstsHEssQE6K7A+Ky2wciyxATorsD8rLbBzLLAAFrEBOiuwQCstsHQssQA7Ky6xLgEUKy2wdSyxADsrsD4rLbB2LLEAOyuwPystsHcssQA7K7BAKy2weCyxATsrsD4rLbB5LLEBOyuwPystsHossQE7K7BAKy2weyyxADwrLrEuARQrLbB8LLEAPCuwPistsH0ssQA8K7A/Ky2wfiyxADwrsEArLbB/LLEBPCuwPistsIAssQE8K7A/Ky2wgSyxATwrsEArLbCCLLEAPSsusS4BFCstsIMssQA9K7A+Ky2whCyxAD0rsD8rLbCFLLEAPSuwQCstsIYssQE9K7A+Ky2whyyxAT0rsD8rLbCILLEBPSuwQCstsIksswkEAgNFWCEbIyFZQiuwCGWwAyRQeLEFARVFWDBZLQAAAABLuAALUlixAQGOWbABuQgACABjcLEAB0K0AC0AAwAqsQAHQrc0BCAIEgUDCCqxAAdCtzoCKgYZAwMIKrEACkK8DUAIQATAAAMACSqxAA1CvABAAEAAQAADAAkqsQMARLEkAYhRWLBAiFixAwBEsSYBiFFYugiAAAEEQIhjVFixA2REWVlZWbc2BCIIFAUDDCq4Af+FsASNsQIARLMFZAYAREQA';
const SAHEL_FACE=`@font-face{font-family:SahelX;src:url(data:font/ttf;base64,${SAHEL_B64}) format('truetype');font-display:swap}`;
const MATHJAX_TAG='<script>'+String.raw`window.MathJax={loader:{load:['[tex]/ams','[tex]/mathtools','[tex]/mhchem','[tex]/cancel','[tex]/color','[tex]/braket','[tex]/cases','[tex]/gensymb','[tex]/upgreek','[tex]/unicode','[tex]/boldsymbol','[tex]/enclose','[tex]/extpfeil','[tex]/bbox','[tex]/centernot','[tex]/empheq']},tex:{packages:{'[+]':['ams','mathtools','mhchem','cancel','color','braket','cases','gensymb','upgreek','unicode','boldsymbol','enclose','extpfeil','bbox','centernot','empheq']}},options:{enableAssistiveMml:false,menuOptions:{settings:{assistiveMml:false}}},svg:{fontCache:'local',mtextFont:'Tahoma, Arial, sans-serif'},startup:{typeset:false,ready:function(){MathJax.startup.defaultReady();var css=MathJax.svgStylesheet();if(!document.getElementById(css.id))document.head.appendChild(css);MathJax.startup.promise.then(function(){if(window.upgradeMath)upgradeMath(document)})}}};
(function(){
 var MJ=['https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-svg.js','https://cdnjs.cloudflare.com/ajax/libs/mathjax/3.2.2/es5/tex-svg.js','https://unpkg.com/mathjax@3.2.2/es5/tex-svg.js'];
 var KT=['https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/','https://cdnjs.cloudflare.com/ajax/libs/KaTeX/0.16.11/','https://unpkg.com/katex@0.16.11/dist/'];
 function load(tag,url,ok,fail){
  var el=document.createElement(tag),done=false;
  function end(good){if(done)return;done=true;clearTimeout(t);if(good)ok();else{el.remove();fail();}}
  var t=setTimeout(function(){end(false)},8000);
  el.onload=function(){end(true)};el.onerror=function(){end(false)};
  if(tag==='link'){el.rel='stylesheet';el.href=url;}else{el.async=true;el.src=url;}
  document.head.appendChild(el);
 }
 function mathjax(i){
  if(i>=MJ.length)return katexLib(0);
  load('script',MJ[i],function(){},function(){mathjax(i+1)});
 }
 function katexLib(i){
  if(i>=KT.length)return;
  function next(){katexLib(i+1)}
  load('link',KT[i]+'katex.min.css',function(){load('script',KT[i]+'katex.min.js',function(){window.katexReady=true;if(window.upgradeMath)upgradeMath(document)},next)},next);
 }
 mathjax(0);
})();`+'</scr'+'ipt>';
const EXAM_MATH_CSS=`.math-source{direction:ltr;unicode-bidi:isolate;display:inline-block;vertical-align:middle;max-width:100%;overflow:visible;white-space:normal;font-family:'Cambria Math','STIX Two Math',Cambria,serif;font-size:1.12em;line-height:1.65;padding:0 .12em;margin:0 .08em;color:inherit}.math-source mjx-container{margin:0!important;max-width:none!important;overflow:visible!important}.math-display{display:block;text-align:center;overflow:visible;margin:.35em 0}.math-error{color:inherit}.math{direction:ltr;unicode-bidi:isolate;display:inline-block;vertical-align:-.18em;max-width:100%;overflow:visible;white-space:normal;font-family:'Cambria Math','STIX Two Math',Cambria,serif;font-size:1.16em;line-height:1.65;padding:0 .12em;margin:0 .08em;color:#172554}.frac{display:inline-flex;flex-direction:column;justify-content:center;vertical-align:middle;text-align:center;line-height:1.05;margin:0 3px;min-width:1.05em}.frac>span:first-child{border-bottom:1.4px solid currentColor;padding:0 4px 3px}.frac>span:last-child{padding:3px 4px 0}.radical{display:inline-flex;align-items:center;vertical-align:middle}.radical>span{border-top:1.4px solid currentColor;padding:2px 4px 0}.ovl{border-top:1.4px solid currentColor}.textext{font-family:Tahoma,Arial,sans-serif;font-size:.9em}.math sup,.math sub{font-size:.72em;line-height:0;position:relative;vertical-align:baseline}.math sup{top:-.58em}.math sub{bottom:-.22em}.matrix-fallback{display:inline-flex;align-items:center;vertical-align:middle;gap:2px;white-space:nowrap}.matrix-table{display:inline-flex;flex-direction:column;gap:1px;padding:1px 3px}.matrix-row{display:flex;justify-content:space-around;gap:.5em;min-height:1.15em}.matrix-cell{display:inline-block;min-width:1em;text-align:center}.matrix-open,.matrix-close{font-size:1.8em;line-height:1;font-family:serif}.question .math,.qtext .math,.otext .math{white-space:normal}`;
const EXAM_MATH_JS=String.raw`
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
var FA_LETTER=/[\u0600-\u065F\u066D-\u06EF\u06FA-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF\u200c]/;
// آماده‌سازی TeX: حروف و عدد فارسی داخل \text قرار می‌گیرند تا جدا و برعکس نشوند
function fixTex(tex){
 var t=String(tex).trim();
 if(t.indexOf('\\begin')<0)t=t.replace(/\\\\(?=(d?frac|sqrt|times|div|pm|le|ge|neq|pi)(?![A-Za-z]))/g,'\\');
 t=t.replace(/(^|[^\\])%/g,'$1\\%');
 var parts=t.split(/(\\(?:text[a-z]*|mbox)\s*\{(?:[^{}]|\{[^{}]*\})*\})/);
 for(var i=0;i<parts.length;i+=2)parts[i]=parts[i].replace(/[\u0600-\u06FF\u200c]+(?: +[\u0600-\u06FF\u200c]+)*/g,'\\text{$&}');
 return parts.join('');
}
function mathNode(tex,display){
 var value=fixTex(tex==null?'':tex);
 if(!value)return '';
 return '<span class="math-source '+(display?'math-display':'math-inline')+'" dir="ltr" data-display="'+(display?'1':'0')+'" data-tex="'+esc(value)+'">'+simpleTex(value)+'</span>';
}
var TEX_SYM={times:'×',div:'÷',pm:'±',mp:'∓',cdot:'·',le:'≤',leq:'≤',ge:'≥',geq:'≥',neq:'≠',ne:'≠',approx:'≈',equiv:'≡',sim:'∼',cong:'≅',infty:'∞',pi:'π',theta:'θ',alpha:'α',beta:'β',gamma:'γ',Delta:'Δ',delta:'δ',lambda:'λ',mu:'μ',angle:'∠',triangle:'△',perp:'⊥',parallel:'∥',circ:'°',degree:'°',in:'∈',notin:'∉',subset:'⊂',subseteq:'⊆',cup:'∪',cap:'∩',emptyset:'∅',varnothing:'∅',to:'→',rightarrow:'→',Rightarrow:'⇒',leftarrow:'←',Leftrightarrow:'⇔',sum:'∑',prod:'∏',int:'∫',ldots:'…',cdots:'⋯',dots:'…',mid:'|',lvert:'|',rvert:'|',quad:' ',qquad:'  '};
function simpleTex(tex){
 var s=String(tex),i=0;
 function group(){
  while(s[i]===' ')i++;
  if(s[i]==='{'){i++;return seq('}');}
  if(s[i]==='\\')return command();
  return i<s.length?esc(s[i++]):'';
 }
 function rawGroup(){
  while(s[i]===' ')i++;
  if(s[i]!=='{')return s[i++]||'';
  var d=0,start=++i;
  for(;i<s.length;i++){if(s[i]==='{')d++;else if(s[i]==='}'){if(!d)break;d--;}}
  return s.slice(start,i++);
 }
 function command(){
  i++;
  var m=/^[A-Za-z]+/.exec(s.slice(i));
  if(!m){var c=s[i++]||'';return c==='\\'?'<br>':(c===','||c===';'||c===' '?' ':(c==='!'?'':esc(c)));}
  var name=m[0];i+=name.length;
  if(/^[dtc]?frac$/.test(name)){var a=group(),b=group();return '<span class="frac"><span>'+a+'</span><span>'+b+'</span></span>';}
  if(name==='sqrt'){var n='';if(s[i]==='['){var e=s.indexOf(']',i);if(e>0){n='<sup>'+esc(s.slice(i+1,e))+'</sup>';i=e+1;}}return '<span class="radical">'+n+'√<span>'+group()+'</span></span>';}
  if(/^(text[a-z]*|mbox|mathrm|operatorname)$/.test(name))return '<span class="textext" dir="auto">'+esc(rawGroup())+'</span>';
  if(name==='overline'||name==='bar'||name==='overrightarrow'||name==='overleftrightarrow'||name==='hat'||name==='vec')return '<span class="ovl">'+group()+'</span>';
  if(name==='mathbb'||name==='mathbf'||name==='boldsymbol')return '<b>'+group()+'</b>';
  if(name==='left'||name==='right'){if(s[i]==='.')i++;return '';}
  if(name==='begin'||name==='end'){rawGroup();return '<br>';}
  return TEX_SYM.hasOwnProperty(name)?TEX_SYM[name]:esc(name);
 }
 function seq(close){
  var out='';
  while(i<s.length){
   var c=s[i];
   if(c===close){i++;break;}
   if(c==='\\')out+=command();
   else if(c==='{'){i++;out+=seq('}');}
   else if(c==='^'){i++;var up=group();out+=up==='°'?up:'<sup>'+up+'</sup>';}
   else if(c==='_'){i++;out+='<sub>'+group()+'</sub>';}
   else if(c==='&'){i++;out+=' ';}
   else{out+=esc(c);i++;}
  }
  return out;
 }
 return seq('');
}
function upgradeMath(root){
 var mj=window.MathJax&&typeof MathJax.tex2svg==='function',kt=window.katexReady&&window.katex;
 if(!root||(!mj&&!kt))return;
 root.querySelectorAll('.math-source[data-tex]').forEach(function(el){
  if(el.getAttribute('data-rendered')==='1')return;
  var tex=el.getAttribute('data-tex')||'',display=el.getAttribute('data-display')==='1';
  try{
   if(mj){
    var node=MathJax.tex2svg(tex,{display:display});
    if(node.querySelector('mjx-merror,[data-mml-node="merror"]'))return;
    el.replaceChildren(node);
   }else{
    el.innerHTML=katex.renderToString(tex,{displayMode:display,output:'html',throwOnError:true,strict:'ignore'});
   }
   el.setAttribute('data-rendered','1');
  }catch(e){}
 });
}
function plainText(s){return esc(s).replace(/\n/g,'<br>')}
var MATH_RE=/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$((?:\\.|[^$\\])+?)\$/g;
// متن را به تکه‌ها می‌شکند، ولی داخل { } را هرگز نمی‌شکند
function splitTokens(s){
 var out=[],cur='',depth=0,kind='';
 for(var i=0;i<s.length;i++){
  var c=s[i],k=/\s/.test(c)?'s':(FA_LETTER.test(c)?'f':'m');
  if(depth===0&&cur&&k!==kind){out.push(cur);cur='';}
  if(depth===0)kind=k;
  cur+=c;
  if(c==='\\'&&i+1<s.length){cur+=s[++i];continue;}
  if(c==='{')depth++;else if(c==='}'&&depth>0)depth--;
 }
 if(cur)out.push(cur);
 return out;
}
function isMathy(t){
 if(/\\[A-Za-z]+/.test(t))return true;
 if(FA_LETTER.test(t))return false;
 return !/[A-Za-z]{2,}/.test(t.replace(/\b(sin|cos|tan|cot|log|ln)\b/g,''));
}
function renderRun(run){
 var tail=(run.match(/[.,:;?]+$/)||[''])[0];
 var body=run.slice(0,run.length-tail.length);
 var cmd=/\\[A-Za-z]+/.test(body);
 var op=/[=+*×÷^_<>≤≥≠±∓√∞∑∏∫·²³]|\d[A-Za-z]|[A-Za-z]\d|[\d۰-۹)]\s*\/\s*[\d۰-۹(]|(^|\s)[-−]\s*[\dA-Za-z۰-۹(]|[\dA-Za-z۰-۹)]\s+[-−]\s+[\dA-Za-z۰-۹(]/.test(body);
 if(!(cmd||(op&&/[A-Za-z0-9۰-۹]/.test(body))))return plainText(run);
 // آکولادِ مجموعه‌ها مثل {1,2,3} نباید حذف شود
 if(!cmd&&!/[\^_]/.test(body))body=body.replace(/[{}]/g,'\\$&');
 return mathNode(body,false)+plainText(tail);
}
// تکه‌های ریاضیِ پشت‌سرهم یک فرمول می‌شوند تا در متن راست‌به‌چپ جابه‌جا نشوند
function renderTokens(segment){
 var out='',run='',space='';
 function flush(){if(run)out+=renderRun(run);out+=plainText(space);run='';space='';}
 splitTokens(segment).forEach(function(t){
  if(/^\s+$/.test(t)){if(/\n/.test(t)){space+=t;flush();}else space+=t;return;}
  if(isMathy(t)){if(run)run+=space;else out+=plainText(space);space='';run+=t;}
  else{flush();out+=plainText(t);}
 });
 flush();
 return out;
}
function renderBareTexInText(value){
 var raw=String(value==null?'':value),out='',last=0,m;
 var envRe=/\\begin\{([A-Za-z*]+)\}([\s\S]*?)\\end\{\1\}/g;
 while((m=envRe.exec(raw))){
  out+=renderTokens(raw.slice(last,m.index))+mathNode(m[0],false);
  last=envRe.lastIndex;
 }
 return out+renderTokens(raw.slice(last));
}
function rich(el,text){
 var raw=String(text==null?'':text).replace(/\*\*/g,'');
 var outside=raw.replace(new RegExp(MATH_RE.source,'g'),' ').replace(/\\[A-Za-z]+/g,' ');
 el.setAttribute('dir',/[\u0600-\u06FF]/.test(raw)?'rtl':(/[A-Za-z]{2,}/.test(outside)?'ltr':'rtl'));
 var re=new RegExp(MATH_RE.source,'g'),last=0,out='',m;
 while((m=re.exec(raw))){
  out+=renderBareTexInText(raw.slice(last,m.index));
  out+=mathNode(m[1]||m[2]||m[3]||m[4],!!(m[1]||m[2]));
  last=re.lastIndex;
 }
 el.innerHTML=out+renderBareTexInText(raw.slice(last));
 upgradeMath(el);
}
`;
const EXAM_APP_JS=String.raw`
var index=0,answers={},finished=false,clock=null,minutes=0,negativeMarking=false;
function $(id){return document.getElementById(id)}
function fa(n){return Number(n).toLocaleString('fa-IR')}
var levelText=[DATA.meta.grade,DATA.meta.subject,DATA.meta.chapter||'همه فصل‌ها',DATA.meta.section||'همه بخش‌ها',DATA.meta.difficulty||'همه سطح‌ها'].filter(Boolean).join(' | ');
$('meta').textContent=levelText+' — '+DATA.questions.length+' سؤال';
function render(){
 var q=DATA.questions[index];$('number').textContent='سؤال '+(index+1)+' از '+DATA.questions.length;rich($('question'),q.question);$('options').innerHTML='';
 for(var n=1;n<=4;n++){(function(n){var label=document.createElement('label');label.className='opt'+(answers[q.id]===n?' selected':'');var radio=document.createElement('input');radio.type='radio';radio.name='answer';radio.checked=answers[q.id]===n;radio.disabled=finished;radio.onchange=function(){answers[q.id]=n;render()};var span=document.createElement('span');span.className='otext';rich(span,q['option'+n]);label.appendChild(radio);label.appendChild(span);$('options').appendChild(label)})(n)}
 $('prev').disabled=index===0||finished;$('next').disabled=index===DATA.questions.length-1||finished;$('submit').classList.toggle('hidden',finished);$('bar').style.width=((index+1)/DATA.questions.length*100)+'%';$('answered').textContent='پاسخ‌داده‌شده: '+Object.keys(answers).length+' / '+DATA.questions.length;$('nav').innerHTML='';
 DATA.questions.forEach(function(x,i){var b=document.createElement('button');b.textContent=i+1;b.className=(answers[x.id]?'done ':'')+(i===index?'current':'');b.disabled=finished;b.onclick=function(){index=i;render()};$('nav').appendChild(b)});
}
$('prev').onclick=function(){if(index>0){index--;render()}};$('next').onclick=function(){if(index<DATA.questions.length-1){index++;render()}};
function finish(){
 if(finished)return;finished=true;clearInterval(clock);var correct=0,wrong=0,unanswered=0,levels={'آسان':0,'متوسط':0,'سخت':0};
 DATA.questions.forEach(function(q){if(levels[q.difficulty]!==undefined)levels[q.difficulty]++;if(!answers[q.id])unanswered++;else if(answers[q.id]===Number(q.correct_option))correct++;else wrong++});
 var total=DATA.questions.length,score=negativeMarking?Math.max(0,correct-wrong/3):correct,pct=Math.round(score/total*100);
 ['exam','navCard','progressCard'].forEach(function(id){$(id).classList.add('hidden')});$('result').classList.remove('hidden');var color=pct>=70?'#0f9f6e':pct>=40?'#d98a04':'#d9364c';var msg=pct>=90?'درخشان بود!':pct>=70?'عالی پیش رفتی':pct>=40?'خوب است، جای رشد داری':'با مرور دوباره قوی‌تر می‌شوی';$('result').style.setProperty('--tone',color);$('msg').textContent=msg;
 $('stats').innerHTML=[['درست',correct,'ok'],['اشتباه',wrong,'no'],['بی‌پاسخ',unanswered,'na']].map(function(r,i){return '<div class="stat '+r[2]+'" style="animation-delay:'+(.5+i*.15)+'s"><b>'+fa(r[1])+'</b>'+r[0]+'</div>'}).join('');
 $('typeSummary').textContent='نمره خام: '+fa(correct)+' از '+fa(total)+' | نمره نهایی: '+fa(score.toFixed(2))+' از '+fa(total)+' | '+(negativeMarking?'با نمره منفی':'بدون نمره منفی')+' | سطح سؤال‌ها: آسان '+fa(levels['آسان'])+'، متوسط '+fa(levels['متوسط'])+'، سخت '+fa(levels['سخت']);
 var groups={wrong:[],correct:[],unanswered:[]};DATA.questions.forEach(function(q,i){var mine=answers[q.id],right=Number(q.correct_option),status=!mine?'unanswered':mine===right?'correct':'wrong';var box=document.createElement('article');box.className='review-item '+status;var head=document.createElement('div');head.className='qtitle';head.innerHTML='<span class="qno">سؤال '+fa(i+1)+'</span><div class="qtext"></div>';rich(head.lastChild,q.question);box.appendChild(head);function line(cls,label,n){var p=document.createElement('div');p.className='ansline '+cls;p.innerHTML='<b>'+label+'</b><div class="otext"></div>';rich(p.lastChild,q['option'+n]);box.appendChild(p)}if(status==='wrong')line('no','✗ پاسخ تو',mine);line('ok',status==='correct'?'✓ پاسخ تو':'✓ پاسخ درست',right);if(q.explanation){var exp=document.createElement('div');exp.className='explain';rich(exp,q.explanation);box.appendChild(exp)}groups[status].push(box)});
 var tabs=[['wrong','پاسخ‌های اشتباه'],['correct','پاسخ‌های درست'],['unanswered','بی‌پاسخ']].filter(function(t){return t[0]!=='unanswered'||unanswered});$('review').innerHTML='';$('tabs').innerHTML='';function show(key){tabs.forEach(function(t){$('sec-'+t[0]).classList.toggle('off',t[0]!==key);$('tab-'+t[0]).setAttribute('aria-selected',t[0]===key)})}
 tabs.forEach(function(t){var btn=document.createElement('button');btn.id='tab-'+t[0];btn.className='tab';btn.setAttribute('role','tab');btn.textContent=t[1]+' ('+fa(groups[t[0]].length)+')';btn.onclick=function(){show(t[0])};$('tabs').appendChild(btn);var sec=document.createElement('section');sec.id='sec-'+t[0];sec.className='sec';sec.innerHTML='<h3>'+t[1]+'</h3>';if(!groups[t[0]].length)sec.insertAdjacentHTML('beforeend','<p class="muted">'+(t[0]==='wrong'?'هیچ پاسخ اشتباهی نداری.':'در این بخش سؤالی نیست.')+'</p>');groups[t[0]].forEach(function(x){sec.appendChild(x)});$('review').appendChild(sec)});show(wrong?'wrong':'correct');
 var still=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches,t0=null;function step(t){if(!t0)t0=t;var k=still?1:Math.min(1,(t-t0)/1600),v=pct*(1-Math.pow(1-k,3));$('pct').textContent=fa(Math.round(v))+'٪';$('arc').style.strokeDashoffset=100-v;if(k<1)requestAnimationFrame(step)}requestAnimationFrame(step);
 if(pct>=70&&!still)for(var i=0;i<70;i++){var c=document.createElement('i');c.className='confetti';c.style.left=Math.random()*100+'vw';c.style.background=['#2563eb','#0f9f6e','#f59e0b','#e11d74'][i%4];c.style.animationDelay=Math.random()*1.2+'s';document.body.appendChild(c);setTimeout(function(n){n.remove()},4800,c)}
 $('timer').textContent='پایان';window.scrollTo(0,0);
}
$('submit').onclick=function(){var left=DATA.questions.length-Object.keys(answers).length;$('confirmText').textContent=left>0?('هنوز '+left+' سؤال بدون پاسخ است. آزمون پایان یابد؟'):'آزمون پایان یابد و نتیجه نمایش داده شود؟';$('confirmBox').classList.remove('hidden')};$('confirmYes').onclick=finish;$('confirmNo').onclick=function(){$('confirmBox').classList.add('hidden')};
var selectedMinutes=20;
document.querySelectorAll('[data-minutes]').forEach(function(button){button.onclick=function(){selectedMinutes=Number(button.dataset.minutes);document.querySelectorAll('[data-minutes]').forEach(function(x){x.classList.toggle('chosen',x===button);x.setAttribute('aria-pressed',x===button?'true':'false')})}});
function makeTimerDraggable(){var box=$('timerWidget'),handle=$('timerDrag'),drag=false,sx=0,sy=0,left=0,top=0;
 handle.addEventListener('pointerdown',function(e){if(e.target.closest('button'))return;drag=true;var r=box.getBoundingClientRect();sx=e.clientX;sy=e.clientY;left=r.left;top=r.top;handle.setPointerCapture(e.pointerId);e.preventDefault()});
 handle.addEventListener('pointermove',function(e){if(!drag)return;var x=Math.max(4,Math.min(window.innerWidth-box.offsetWidth-4,left+e.clientX-sx));var y=Math.max(4,Math.min(window.innerHeight-box.offsetHeight-4,top+e.clientY-sy));box.style.left=x+'px';box.style.top=y+'px';box.style.right='auto';box.style.bottom='auto'});
 function stop(){drag=false}handle.addEventListener('pointerup',stop);handle.addEventListener('pointercancel',stop);
}
// Timer remains in normal document flow; dragging is intentionally disabled.
$('startExam').onclick=function(){minutes=selectedMinutes;negativeMarking=document.querySelector('input[name="negative"]:checked').value==='yes';var theme=document.querySelector('input[name="theme"]:checked').value;document.body.classList.toggle('dark',theme==='dark');$('setupModal').classList.add('hidden');var deadline=Date.now()+minutes*60000;function tick(){if(finished)return;var sec=Math.max(0,Math.ceil((deadline-Date.now())/1000));$('timer').textContent=String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0');if(sec<=0)finish()}clock=setInterval(tick,250);tick();render()};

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

#setupModal{position:fixed;inset:0;z-index:50;display:grid;place-items:center;padding:16px;background:rgba(15,23,42,.72);backdrop-filter:blur(7px)}
#setupModal.hidden{display:none}.setup-panel{width:min(100%,480px);max-height:92dvh;overflow:auto;background:#fff;color:#172033;border-radius:20px;padding:20px;box-shadow:0 25px 80px #0005}
.setup-panel h2{margin:0 0 8px}.setup-panel p{line-height:1.9}.setup-row{margin:14px 0;padding:12px;border:1px solid #dbe3ed;border-radius:12px}.setup-row label{display:block;margin:8px 0}

/* تم تاریک با کنتراست یکپارچه برای متن عادی، گزینه‌ها، فرمول‌ها و نتیجه */
:root{color-scheme:light}
body.dark{color-scheme:dark;background:#0b1220!important;color:#f1f5f9!important;background-image:none!important}
body.dark .top,body.dark .card,body.dark .opt,body.dark .review-item,body.dark .setup-panel,body.dark .stat,body.dark .explain,body.dark .confirm{background:#172033!important;color:#f1f5f9!important;border-color:#475569!important}
body.dark .brand,body.dark h1,body.dark h2,body.dark h3,body.dark strong,body.dark b,body.dark label,body.dark p,body.dark li,body.dark .qtitle,body.dark .qtext,body.dark .otext,body.dark .review-item *{color:#f1f5f9!important}
body.dark .muted,body.dark .footer,body.dark .footer .chatid{color:#cbd5e1!important}
body.dark .opt{background:#1e293b!important;color:#f8fafc!important}
body.dark .opt:hover,body.dark .opt.selected{background:#233b5b!important;border-color:#93c5fd!important}
body.dark .opt input{accent-color:#60a5fa}
body.dark .timer{background:#3b1720!important;color:#fecdd3!important;border-color:#fb7185!important}
body.dark .stat b{color:#f8fafc!important}
body.dark .stat.ok,body.dark .ansline.ok{background:#123b30!important;color:#bbf7d0!important}
body.dark .stat.no,body.dark .ansline.no{background:#451b27!important;color:#fecdd3!important}
body.dark .stat.na{background:#263449!important;color:#e2e8f0!important}
body.dark .explain{background:#102c2b!important;color:#ecfdf5!important;border-color:#2dd4bf!important}
body.dark .level{background:#334155!important;color:#f1f5f9!important}
body.dark .tab{background:#334155!important;color:#f1f5f9!important}
body.dark .tab[aria-selected=true]{background:#1d4ed8!important;color:#fff!important}
body.dark button.secondary{background:#334155!important;color:#f8fafc!important}
body.dark .progress{background:#334155!important}
body.dark .setup-row{background:#1e293b!important;border-color:#475569!important;color:#f1f5f9!important}
body.dark .setup-row input{color:#f8fafc!important;background:#0f172a!important;border-color:#64748b!important}
body.dark .watermark{background:#1e293b!important;color:#e2e8f0!important;border-color:#475569!important}
/* MathJax may emit SVG paths and inline black fills; force a readable foreground in dark mode. */
body.dark mjx-container,body.dark mjx-container[jax],body.dark .mj,body.dark .math-source,body.dark .mjx-container *{color:#f8fafc!important}
body.dark mjx-container[jax="SVG"] svg,body.dark mjx-container[jax="SVG"] path,body.dark .mj svg,body.dark .mj svg path{fill:#f8fafc!important;stroke:#f8fafc!important}
body.dark mjx-container[jax="CHTML"] .mjx-math,body.dark mjx-container[jax="CHTML"] .mjx-char{color:#f8fafc!important}
.timer-widget{position:static;z-index:auto;width:max-content;min-width:145px;max-width:100%;margin:12px 0 12px auto;border:1px solid #cbd5e1;border-radius:15px;background:rgba(255,255,255,.97);box-shadow:0 4px 14px #0f172a18;padding:7px;touch-action:auto}
.timer-drag{display:flex;align-items:center;gap:9px;cursor:default;user-select:none}
.timer-drag>span{font-size:10px;color:#64748b;white-space:nowrap}
.timer-widget .timer{font-size:20px;padding:5px 9px;min-width:82px;text-align:center}
.duration-buttons{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:12px}
.duration-buttons button{background:#e8eef7;color:#26364d;box-shadow:none;border:2px solid transparent}
.duration-buttons button.chosen{background:#dbeafe;color:#1d4ed8;border-color:#2563eb}
.duration-buttons button:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}
@media(max-width:480px){.timer-widget{margin:10px 0 10px auto;max-width:100%}.timer-drag>span{font-size:9px}.timer-widget .timer{font-size:18px}}
body.dark .timer-widget{background:#172033!important;border-color:#64748b!important}
body.dark .timer-drag>span{color:#cbd5e1!important}
body.dark .duration-buttons button{background:#334155!important;color:#f1f5f9!important}
body.dark .duration-buttons button.chosen{background:#1e40af!important;color:#fff!important;border-color:#93c5fd!important}
</style></head><body><div class="watermark">@hamyarr_bot · ID: ${escapeHtml(meta.chat_id||'نامشخص')}</div><main class="wrap"><header class="top"><div><div class="brand">همیار بات | @hamyarr_bot</div><h2 style="margin:5px 0 6px">آزمون اختصاصی شما</h2><div class="muted" id="meta"></div><div class="muted">شناسه دانش‌آموز: <b>${escapeHtml(meta.chat_id||'نامشخص')}</b></div></div></header><aside id="timerWidget" class="timer-widget" aria-label="زمان باقی‌مانده"><div id="timerDrag" class="timer-drag" title="برای جابه‌جایی بکشید"><span>زمان باقی‌مانده · جابه‌جایی</span><div class="timer" id="timer">--:--</div></div></aside>
<section class="top" id="progressCard"><div style="flex:1"><div id="progressText" class="muted"></div><div class="progress"><div class="bar" id="bar"></div></div></div><div class="muted" id="answered"></div></section><section class="card" id="exam"><div class="muted" id="number"></div><p class="qtitle qtext" id="question"></p><div class="opts" id="options"></div><div class="actions"><button class="secondary" id="prev">قبلی</button><button id="next">بعدی</button><button class="secondary" id="submit">پایان آزمون و مشاهده نتیجه</button></div><div class="confirm hidden" id="confirmBox"><div id="confirmText"></div><button id="confirmYes">بله، پایان آزمون</button><button class="secondary" id="confirmNo">ادامه آزمون</button></div></section><section class="card" id="navCard"><strong>رفتن به سؤال</strong><div class="nav" id="nav"></div></section><section class="card hidden" id="result"><div class="result"><div class="ring"><svg viewBox="0 0 36 36"><circle class="track" cx="18" cy="18" r="15.9155"/><circle id="arc" cx="18" cy="18" r="15.9155"/></svg><div id="pct">۰٪</div></div><h2 id="msg"></h2><div class="stats" id="stats"></div><p class="muted" id="typeSummary"></p><div class="tabs" id="tabs" role="tablist"></div><div id="review"></div></div><div class="actions"><button onclick="window.print()">🖨 چاپ نتیجه</button></div></section><footer class="muted footer"><div class="brand">همیار بات | @hamyarr_bot</div>این آزمون توسط دستیار هوشمند دانش‌آموز ایرانی ساخته شده است.<span class="chatid">Chat ID: ${escapeHtml(meta.chat_id||'نامشخص')}</span></footer></main>
<section id="setupModal" role="dialog" aria-modal="true" aria-labelledby="setupTitle"><div class="setup-panel"><h2 id="setupTitle">🌟 به آزمون همیار خوش آمدید!</h2><p>قبل از شروع، تنظیمات آزمون را مشخص کنید. این مرحله برای شروع آزمون الزامی است.</p><div class="setup-row"><b>۱. پوسته آزمون</b><label><input type="radio" name="theme" value="light" checked> روشن</label><label><input type="radio" name="theme" value="dark"> تاریک</label></div><div class="setup-row"><b>۲. نمره منفی</b><label><input type="radio" name="negative" value="no" checked> بدون نمره منفی</label><label><input type="radio" name="negative" value="yes"> با نمره منفی (هر ۳ پاسخ غلط، یک پاسخ درست کسر می‌شود)</label></div><div class="setup-row duration-row"><b>۳. زمان آزمون</b><div class="duration-buttons"><button type="button" data-minutes="5" aria-pressed="false">۵ دقیقه</button><button type="button" data-minutes="10" aria-pressed="false">۱۰ دقیقه</button><button type="button" data-minutes="20" class="chosen" aria-pressed="true">۲۰ دقیقه</button><button type="button" data-minutes="30" aria-pressed="false">۳۰ دقیقه</button></div></div><button id="startExam" style="width:100%">شروع آزمون</button><p id="setupError" class="muted" role="alert"></p></div></section><script>const DATA=${data};const DURATION_MIN=${minutes};</script>
<script>${EXAM_MATH_JS}${EXAM_APP_JS}</script>${MATHJAX_TAG}</body></html>`;
}
function buildTeacherPrintHtml(questions,meta,answerKey=false){
 const fa=n=>Number(n).toLocaleString('fa-IR');
 const src=(tag,cls,text)=>`<${tag} class="${cls} rich-src" data-src="${escapeHtml(text)}">${escapeHtml(text)}</${tag}>`;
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
document.querySelectorAll('.rich-src').forEach(function(el){rich(el,el.getAttribute('data-src'))});
</script>${MATHJAX_TAG}</body></html>`;
}


async function uploadLessonNote(req,env){
  let form;try{form=await req.formData()}catch{return json({error:'اطلاعات فرم قابل خواندن نیست.'},400)}
  const file=form.get('file'),grade=String(form.get('grade')||'').trim(),subject=String(form.get('subject')||'').trim(),chapter=String(form.get('chapter')||'').trim();
  if(!file||typeof file.arrayBuffer!=='function')return json({error:'یک یا چند فایل PDF انتخاب کنید.'},400);
  if(!GRADES.includes(grade))return json({error:'پایه باید هفتم، هشتم یا نهم باشد.'},400);
  if(!subject||subject.length>100||!chapter||chapter.length>120)return json({error:'درس و فصل را کامل و معتبر وارد کنید.'},400);
  if(!/\.pdf$/i.test(String(file.name||''))&&file.type!=='application/pdf')return json({error:'فقط فایل PDF پذیرفته می‌شود.'},400);
  if(file.size<1||file.size>20*1024*1024)return json({error:'حجم هر فایل باید حداکثر ۲۰ مگابایت باشد.'},413);
  if(!env.BOT_TOKEN||!env.ADMIN_ID)return json({error:'برای آپلود سایت، متغیرهای BOT_TOKEN و ADMIN_ID باید در Worker تنظیم باشند.'},500);
  const bytes=new Uint8Array(await file.arrayBuffer()),title=String(file.name||'درسنامه.pdf').replace(/\.pdf$/i,'').slice(0,180)||'درسنامه';
  try{
    const formData=new FormData();formData.set('chat_id',String(env.ADMIN_ID));formData.set('caption',`📚 درسنامه جدید سایت\nپایه: ${grade}\nدرس: ${subject}\nفصل: ${chapter}`);
    formData.set('document',new Blob([bytes],{type:'application/pdf'}),String(file.name||'lesson.pdf'));
    const response=await fetch(`https://api.splus.ir/bot${env.BOT_TOKEN}/sendDocument`,{method:'POST',body:formData,signal:AbortSignal.timeout(45000)});
    const result=await response.json().catch(()=>({ok:false,description:'پاسخ نامعتبر از سرویس سروش'}));
    if(!response.ok||!result.ok)throw Error(result.description||`ارسال فایل ناموفق بود (${response.status})`);
    const fileId=result.result?.document?.file_id;
    if(!fileId)throw Error('فایل ارسال شد اما شناسه فایل از سروش دریافت نشد.');
    const saved=await env.DB.prepare("INSERT INTO notes(title,kind,grade,field,file_id,file_type,uploaded_by,created_at,subject,chapter) VALUES(?,'note',?,'',?,'document',?,?,?,?)")
      .bind(title,grade,String(fileId),String(env.ADMIN_ID),now(),subject,chapter).run();
    await log(env,null,'lesson_uploaded_from_site',`note_id=${saved.meta?.last_row_id||''}; grade=${grade}; subject=${subject}; chapter=${chapter}`);
    return json({ok:true,title,grade,subject,chapter,id:saved.meta?.last_row_id||null});
  }catch(e){return json({error:'آپلود درسنامه کامل نشد: '+String(e.message||e).slice(0,200)},502)}
}

// ───── مهاجرت اشتراک از پنل مدیریت ─────
const platformOf=id=>String(id).startsWith('telegram:')?'telegram':'soroush';
async function adminAccountDetails(env,id){
  const u=await env.DB.prepare('SELECT chat_id,first_name,username,phone,user_type,grade,role_selected,is_blocked,created_at,last_seen FROM users WHERE chat_id=?').bind(id).first();
  if(!u)return null;
  const [sub,grades,cool,linked]=await Promise.all([
    env.DB.prepare('SELECT expires_at,is_active FROM subscriptions WHERE chat_id=?').bind(id).first(),
    env.DB.prepare('SELECT grade,expires_at,is_active FROM grade_subscriptions WHERE chat_id=?').bind(id).all(),
    env.DB.prepare('SELECT last_migrated_at FROM migration_cooldowns WHERE chat_id=?').bind(id).first(),
    linkedChat(env,id)
  ]);
  const valid=r=>!!(r&&r.is_active&&Date.parse(r.expires_at)>Date.now());
  const list=[...(sub?[{title:u.user_type==='teacher'?'اشتراک معلم':'اشتراک عمومی',...sub}]:[]),...(grades.results||[]).map(g=>({title:'پایه '+g.grade,...g}))].map(x=>({title:x.title,expires_at:x.expires_at,active:valid(x),days_left:valid(x)?Math.ceil((Date.parse(x.expires_at)-Date.now())/86400000):0}));
  const until=cool?.last_migrated_at?Date.parse(cool.last_migrated_at)+7*86400000:0;
  return {...u,platform:platformOf(id),subscriptions:list,has_active:list.some(x=>x.active),cooldown_until:until>Date.now()?new Date(until).toISOString():null,linked_to:linked};
}
async function adminMigrationCheck(env,source,target){
  if(!source||!target)return {error:'شناسه مبدأ و مقصد را وارد کنید.'};
  if(source===target)return {error:'مبدأ و مقصد نمی‌توانند یکسان باشند.'};
  const [src,dst]=await Promise.all([adminAccountDetails(env,source),adminAccountDetails(env,target)]);
  if(!src||!dst)return {error:(!src?'حساب مبدأ':'حساب مقصد')+' پیدا نشد. کاربر باید حداقل یک بار ربات را باز کرده باشد.'};
  if(!src.has_active)return {error:'حساب مبدأ اشتراک فعال ندارد.',source:src,target:dst};
  const warnings=[];
  if(dst.has_active)warnings.push('اشتراک فعال فعلی حساب مقصد غیرفعال و با اشتراک مبدأ جایگزین می‌شود.');
  if(src.user_type!==dst.user_type)warnings.push('نوع دو حساب متفاوت است (معلم/دانش‌آموز).');
  else if(src.user_type==='student'&&src.grade!==dst.grade)warnings.push('پایه اصلی دو حساب متفاوت است.');
  if(src.platform===dst.platform)warnings.push('هر دو حساب در یک پیام‌رسان هستند.');
  if(dst.is_blocked)warnings.push('حساب مقصد مسدود است.');
  if(src.linked_to===target)warnings.push('این دو حساب به هم متصل‌اند و از قبل اشتراک مشترک دارند.');
  if(src.cooldown_until||dst.cooldown_until)warnings.push('محدودیت هفت‌روزه فعال است؛ برای ادامه باید آن را نادیده بگیرید.');
  return {source:src,target:dst,warnings,cooldown:!!(src.cooldown_until||dst.cooldown_until)};
}
async function adminMigrate(env,b){
  const source=String(b.source||'').trim(),target=String(b.target||'').trim(),reason=String(b.reason||'').trim().slice(0,300);
  const check=await adminMigrationCheck(env,source,target);
  if(check.error)return json({error:check.error},400);
  if(!reason)return json({error:'دلیل مهاجرت را بنویسید.'},400);
  if(check.cooldown&&!b.ignore_cooldown)return json({error:'محدودیت هفت‌روزه فعال است.'},409);
  const t=now();
  const snapshot={by_admin:true,reason,ignored_cooldown:check.cooldown,source_subscriptions:check.source.subscriptions,destination_subscriptions:check.target.subscriptions};
  const off=(table,id)=>env.DB.prepare(`UPDATE ${table} SET is_active=0,updated_at=? WHERE chat_id=?`).bind(t,id);
  const cool=id=>env.DB.prepare('INSERT INTO migration_cooldowns(chat_id,last_migrated_at) VALUES(?,?) ON CONFLICT(chat_id) DO UPDATE SET last_migrated_at=excluded.last_migrated_at').bind(id,t);
  // همه دستورها در یک تراکنش اجرا می‌شوند: یا کامل انجام می‌شود یا هیچ.
  await env.DB.batch([
    env.DB.prepare('INSERT INTO subscription_migration_history(source_chat,target_chat,source_platform,target_platform,migrated_at,subscription_snapshot_json) VALUES(?,?,?,?,?,?)').bind(source,target,check.source.platform,check.target.platform,t,JSON.stringify(snapshot)),
    off('subscriptions',target),off('grade_subscriptions',target),
    env.DB.prepare('INSERT INTO subscriptions(chat_id,expires_at,is_active,reminded_3d,updated_at) SELECT ?,expires_at,is_active,0,? FROM subscriptions WHERE chat_id=? ON CONFLICT(chat_id) DO UPDATE SET expires_at=excluded.expires_at,is_active=excluded.is_active,reminded_3d=0,updated_at=excluded.updated_at').bind(target,t,source),
    env.DB.prepare('INSERT INTO grade_subscriptions(chat_id,grade,expires_at,is_active,created_at,updated_at) SELECT ?,grade,expires_at,is_active,created_at,? FROM grade_subscriptions WHERE chat_id=? ON CONFLICT(chat_id,grade) DO UPDATE SET expires_at=excluded.expires_at,is_active=excluded.is_active,updated_at=excluded.updated_at').bind(target,t,source),
    off('subscriptions',source),off('grade_subscriptions',source),
    cool(source),cool(target)
  ]);
  await log(env,source,'admin_subscription_migrated_out',`target=${target}; reason=${reason}`);
  await log(env,target,'admin_subscription_migrated_in',`source=${source}; reason=${reason}`);
  let notified=null;
  if(b.notify){const r=await Promise.all([send(env,source,'ℹ️ اشتراک این حساب توسط مدیریت همیار به حساب دیگر شما منتقل شد.'),send(env,target,'✅ اشتراک توسط مدیریت همیار به این حساب منتقل شد.')]);notified=r.map(x=>!!x?.ok);}
  return json({ok:true,notified});
}
async function adminMigrationApi(req,env,url){
  if(req.method==='POST'){let b;try{b=await req.json()}catch{return json({error:'درخواست نامعتبر است.'},400)}return adminMigrate(env,b);}
  const find=String(url.searchParams.get('find')||'').trim().slice(0,80);
  if(find){const q='%'+find+'%';const r=await env.DB.prepare('SELECT chat_id,first_name,username,phone,user_type,grade FROM users WHERE chat_id LIKE ? OR first_name LIKE ? OR username LIKE ? OR phone LIKE ? ORDER BY last_seen DESC LIMIT 15').bind(q,q,q,q).all();return json({items:r.results||[]});}
  const source=String(url.searchParams.get('source')||'').trim(),target=String(url.searchParams.get('target')||'').trim();
  if(source||target)return json(await adminMigrationCheck(env,source,target));
  const h=await env.DB.prepare('SELECT * FROM subscription_migration_history ORDER BY id DESC LIMIT 50').all();
  return json({history:h.results||[]});
}
async function adminApi(req,env,url){
  if(!env.ADMIN_DASHBOARD_KEY||req.headers.get('X-Admin-Key')!==env.ADMIN_DASHBOARD_KEY)return json({error:'دسترسی غیرمجاز'},401);
  const path=url.pathname.split('/').pop(),q='%'+(url.searchParams.get('q')||'').slice(0,80)+'%';
  if(path==='subscription-migration')return adminMigrationApi(req,env,url);
  if(path==='question-bank-template'&&req.method==='GET')return new Response(null,{status:302,headers:{location:'/question-bank-template.xlsx'}});
  if(path==='notes-upload'&&req.method==='POST')return uploadLessonNote(req,env);
  if(path==='questions-import'&&req.method==='POST'){const res=await importQuestionFile(req,env);await forceExamCatalogRefresh(env);return res;}
  if(path==='questions'&&req.method==='GET'){
    const cols='SELECT id,grade,subject,chapter,section,difficulty,question,correct_option,created_at FROM quiz_questions';
    const r=!url.searchParams.get('q')?await env.DB.prepare(cols+' ORDER BY id DESC LIMIT 200').all():await env.DB.prepare("SELECT id,grade,subject,chapter,section,difficulty,question,correct_option,created_at FROM quiz_questions WHERE grade LIKE ? OR subject LIKE ? OR chapter LIKE ? OR section LIKE ? OR question LIKE ? ORDER BY id DESC LIMIT 200").bind(q,q,q,q,q).all();
    const total=(await examCatalogAll(env)).reduce((n,x)=>n+x.q.length,0);return json({items:r.results,total});
  }
  if(path==='question-filters'&&req.method==='GET'){
    const fields=['grade','subject','chapter','section','difficulty'],filters={};
    let rows=await examCatalogAll(env);
    for(const f of fields){filters[f]=[...new Set(rows.map(x=>x[f]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fa'));if(f==='chapter')sortChapters(filters[f]);const v=String(url.searchParams.get(f)||'').trim();if(v)rows=rows.filter(x=>x[f]===v)}
    return json({filters});
  }
  if(path==='exam-generate'&&req.method==='POST'){
    let body;try{body=await req.json()}catch{return json({error:'درخواست نامعتبر است.'},400)}
    const fields=['grade','subject','chapter','section','difficulty'],selected={};for(const f of fields)selected[f]=String(body[f]||'').trim();
    if(!selected.grade||!selected.subject)return json({error:'انتخاب پایه و درس الزامی است.'},400);
    const count=Number(body.count||10),duration=Number(body.duration_minutes||30);if(!Number.isInteger(count)||count<1||count>20)return json({error:'تعداد سؤال باید بین ۱ تا ۲۰ باشد.'},400);if(!Number.isInteger(duration)||duration<1||duration>300)return json({error:'زمان آزمون باید بین ۱ تا ۳۰۰ دقیقه باشد.'},400);
    const groups=(await examGroups(env,selected.grade,selected.subject)).filter(x=>(!selected.chapter||x.chapter===selected.chapter)&&(!selected.section||x.section===selected.section));
    const pool=examPool(groups,{},selected.difficulty);
    if(pool.length<count)return json({error:`برای این محدوده فقط ${pool.length} سؤال موجود است؛ تعداد درخواستی ${count} سؤال است.`,available:pool.length},422);
    for(let i=pool.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[pool[i],pool[j]]=[pool[j],pool[i]]}const ids=pool.slice(0,count).map(x=>x.id);const found=await env.DB.prepare(`SELECT id,grade,subject,chapter,section,difficulty,question,option1,option2,option3,option4,correct_option,explanation FROM quiz_questions WHERE id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all();
    const byId=new Map((found.results||[]).map(x=>[Number(x.id),x])),chosen=ids.map(id=>byId.get(id)).filter(Boolean),meta={...selected,duration_minutes:duration};
    if(chosen.length!==count){await forceExamCatalogRefresh(env);return json({error:'بانک سؤال تازه تغییر کرده است؛ دوباره تلاش کنید.'},409);}
    const document=buildOfflineExamHtml(chosen,meta);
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
    const r=await env.DB.prepare('DELETE FROM quiz_questions WHERE '+clauses.join(' AND ')).bind(...args).run();await log(env,null,'question_bulk_deleted',JSON.stringify({grade,subject,chapter,section,count:r.meta?.changes||0}));await forceExamCatalogRefresh(env);return json({ok:true,deleted:r.meta?.changes||0});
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
    try{const isTelegram=String(p.receipt_file_id).startsWith('telegram:');const fid=isTelegram?String(p.receipt_file_id).slice(9):p.receipt_file_id;const bytes=isTelegram?await getTelegramFile(env,fid):await getSoroushFile(env,fid);const type=p.receipt_type==='document'?'application/pdf':(p.receipt_type==='photo'?'image/jpeg':'application/octet-stream');return new Response(bytes,{headers:{'content-type':type,'content-disposition':'inline','cache-control':'no-store'}})}catch(e){return json({error:'دریافت فیش از پیام‌رسان ناموفق بود: '+String(e).slice(0,160)},502)}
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
    let r=await env.DB.prepare(`SELECT u.chat_id,u.first_name,u.username,u.user_type,u.grade,u.field,s.expires_at,u.last_seen,COALESCE(u.referral_credit,0) referral_credit,(COALESCE(s.is_active=1 AND julianday(s.expires_at)>julianday('now'),0) OR EXISTS(SELECT 1 FROM grade_subscriptions g WHERE g.chat_id=u.chat_id AND g.is_active=1 AND julianday(g.expires_at)>julianday('now'))) AS is_active,(SELECT MAX(g.expires_at) FROM grade_subscriptions g WHERE g.chat_id=u.chat_id AND g.is_active=1) AS grade_expires FROM users u LEFT JOIN subscriptions s USING(chat_id) WHERE u.chat_id LIKE ? OR u.first_name LIKE ? OR u.username LIKE ? ORDER BY u.created_at DESC LIMIT 200`).bind(q,q,q).all();
    rows=r.results.map(x=>[x.chat_id,x.first_name,x.username,x.user_type,x.grade,x.field,[x.expires_at,x.grade_expires].filter(Boolean).sort().at(-1)||'—',x.last_seen||'—',x.referral_credit,x.is_active? 'فعال':'غیرفعال']);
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
  const setting=async k=>(await env.DB.prepare('SELECT value FROM bot_settings WHERE key=?').bind(k).first())?.value||'';
  const save=(k,v)=>env.DB.prepare(UPSERT_SETTING).bind(k,v).run();
  if(room()>0&&(await setting('reminder_done'))!==today){
    await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_subscriptions_reminder ON subscriptions(is_active,reminded_3d)').run();
    const target=faDate(new Date(Date.now()+3*86400000));
    const due=await env.DB.prepare("SELECT s.chat_id FROM subscriptions s WHERE s.is_active=1 AND s.reminded_3d=0 AND date(s.expires_at,'+3 hours','+30 minutes')=? LIMIT ?").bind(target,room()).all();
    if(!due.results.length)await save('reminder_done',today);
    await Promise.all(due.results.map(async x=>{const r=await send(env,x.chat_id,'⏰ فقط ۳ روز تا پایان اشتراک همیار باقی مانده است.');if(r?.ok)await env.DB.prepare('UPDATE subscriptions SET reminded_3d=1 WHERE chat_id=?').bind(x.chat_id).run()}));
  }
  const n=room();if(n<=0)return;
  // نشانگر پیشرفت: هر کاربر فقط یک بار خوانده می‌شود و پس از پایان، تا فردا هیچ خواندنی نداریم.
  let st={};try{st=JSON.parse(await setting('morning_state')||'{}')}catch{}
  if(st.date!==today)st={date:today,cursor:'',done:false};
  if(st.done)return;
  const users=await env.DB.prepare("SELECT u.chat_id,EXISTS(SELECT 1 FROM daily_sends d WHERE d.chat_id=u.chat_id AND d.send_date=? AND d.kind='morning') AS sent FROM users u WHERE u.chat_id>? AND u.is_approved=1 AND u.is_blocked=0 ORDER BY u.chat_id LIMIT ?").bind(today,st.cursor,n).all();
  if(!users.results.length){st.done=true;return save('morning_state',JSON.stringify(st));}
  st.cursor=users.results.at(-1).chat_id;await save('morning_state',JSON.stringify(st));
  const todo=users.results.filter(u=>!u.sent);if(!todo.length)return;
  const mot=await env.DB.prepare('SELECT text FROM daily_motivation_content WHERE send_date=?').bind(today).first();
  const fallbackMot=mot?null:await env.DB.prepare('SELECT text FROM motivations ORDER BY display_order,id LIMIT 1').first();
  const text='🌱 پیام انگیزشی امروز\n\n'+(mot?.text||fallbackMot?.text||'هر روز فرصتی تازه برای پیشرفت است.');
  const sent=await Promise.all(todo.map(async u=>({chat_id:u.chat_id,result:await send(env,u.chat_id,text)})));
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
async function telegramWebhook(req,env,ctx,url){
  const secret=String(env.TELEGRAM_WEBHOOK_SECRET||'');
  if(!/^[A-Za-z0-9_-]{24,128}$/.test(secret))return json({ok:false,error:'TELEGRAM_WEBHOOK_SECRET باید حداقل ۲۴ نویسه معتبر باشد.'},503);
  const supplied=req.headers.get('X-Telegram-Bot-Api-Secret-Token')||'';
  if(url.pathname!==`/telegram-webhook/${secret}`||supplied!==secret)return json({ok:false},403);
  if(!env.TELEGRAM_BOT_TOKEN)return json({ok:false,error:'TELEGRAM_BOT_TOKEN تنظیم نشده است.'},503);
  let u;try{u=await req.json()}catch{return json({ok:false},400)}
  if(!u||(!u.message&&!u.callback_query)||!Number.isSafeInteger(Number(u.update_id)))return json({ok:false,error:'ساختار update نامعتبر است.'},400);
  const rawChat=(u.callback_query?.message||u.message)?.chat?.id;
  if(rawChat===undefined||rawChat===null)return json({ok:true,ignored:true});
  const cid='telegram:'+String(rawChat);
  u.update_id=4000000000000000+Number(u.update_id);
  if(u.message)u.message.chat.id=cid;
  if(u.callback_query?.message)u.callback_query.message.chat.id=cid;
  if(u.callback_query){u.callback_query.__acknowledged=true;ctx.waitUntil(api(env,'answerCallbackQuery',{callback_query_id:u.callback_query.id,chat_id:cid}));}
  await enqueueWebhookUpdate(env,u);
  ctx.waitUntil(drainChatQueue(env,cid));
  return json({ok:true});
}
async function setupTelegram(req,env,url){
  const key=req.headers.get('X-Admin-Key')||url.searchParams.get('key');
  if(!env.ADMIN_DASHBOARD_KEY||key!==env.ADMIN_DASHBOARD_KEY)return json({error:'دسترسی غیرمجاز'},401);
  if(!env.TELEGRAM_BOT_TOKEN)return json({error:'ابتدا TELEGRAM_BOT_TOKEN را به‌صورت Secret تنظیم کنید.'},400);
  const secret=String(env.TELEGRAM_WEBHOOK_SECRET||'');
  if(!/^[A-Za-z0-9_-]{24,128}$/.test(secret))return json({error:'TELEGRAM_WEBHOOK_SECRET باید حداقل ۲۴ نویسه معتبر باشد.'},400);
  const hook=`${url.origin}/telegram-webhook/${secret}`;
  const r=await telegramRequest(env,'setWebhook',{url:hook,secret_token:secret,allowed_updates:['message','callback_query'],drop_pending_updates:false});
  await env.DB.prepare(UPSERT_SETTING).bind('telegram_webhook_active',r.ok?'1':'0').run();
  return json({ok:!!r.ok,mode:r.ok?'webhook':'failed',webhook_url:hook.replace(secret,'***'),result:r});
}
export default {
  async fetch(req,env0,ctx){
    const env={...env0,__ctx:ctx,__calls:0};let url=new URL(req.url);
    if(url.pathname==='/health'||url.pathname==='/')return json({ok:true,service:'hamyar-cloudflare-worker',time:now()});
    if(url.pathname.startsWith('/admin/api/'))return adminApi(req,env,url);
    if(url.pathname==='/admin')return env.ASSETS.fetch(new Request(new URL('/index.html',url.origin),req));
    if(url.pathname==='/setup')return setup(req,env,url);
    if(url.pathname==='/setup-bale')return setupBale(req,env,url);
    if(url.pathname==='/setup-telegram')return setupTelegram(req,env,url);
    if(req.method==='POST'&&url.pathname.startsWith('/bale-webhook/'))return baleUpdate(req,env,url);
    if(req.method==='POST'&&url.pathname.startsWith('/telegram-webhook/'))return telegramWebhook(req,env,ctx,url);
    if(req.method==='POST'&&(url.pathname==='/webhook'||url.pathname.startsWith('/webhook/')))return webhook(req,env,ctx,url);
    return json({error:'not found'},404)
  },
  async scheduled(event,env0,ctx){
    const env={...env0,__ctx:ctx,__calls:0};
    ctx.waitUntil((async()=>{try{await drainPendingChats(env)}catch(e){await log(env,null,'queue_error',String(e),'error')}try{await poll(env)}catch(e){await log(env,null,'poll_error',String(e),'error')}try{await tick(env)}catch(e){await log(env,null,'tick_error',String(e),'error')}})());
  }
};
 
