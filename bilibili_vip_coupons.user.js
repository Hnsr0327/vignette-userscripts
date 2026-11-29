// ==UserScript==
// @name         B站大会员一键领卡券
// @name:zh-CN   B站大会员一键领卡券
// @namespace    https://www.bilibili.com/
// @version      1.2.1
// @description  一键领取大会员卡券；用户明确开启并设置 UP 主后，每月检查并尝试仅使用 B 币券充电 5 B 币，无法确认时跳转 UP 主空间手动操作
// @description:zh-CN 一键领取大会员卡券；用户明确开启并设置 UP 主后，每月检查并尝试仅使用 B 币券充电 5 B 币，无法确认时跳转 UP 主空间手动操作
// @license      MIT
// @match        https://www.bilibili.com/
// @match        https://www.bilibili.com/?*
// @match        https://www.bilibili.com/index.html*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  const API = "https://api.bilibili.com/x/vip/privilege";
  const CHARGE_API = "https://api.bilibili.com/x/ugcpay/web/v2/trade/elec/pay/quick";
  const WALLET_API = "https://pay.bilibili.com/paywallet/wallet/getUserWallet";
  const STORE_KEY = "bilibiliVipCoupons.charge.v1";
  const SKIP = new Set([8, 9]);
  // 129–131、200 按卡券包页面 coupon-img-{type} 的类名对应
  const NAMES = {
    1: "B币券",
    2: "会员购优惠券",
    3: "漫画福利券",
    4: "会员购包邮券",
    5: "漫画商城优惠券",
    6: "装扮体验卡",
    7: "课堂优惠券",
    129: "游戏代金券包",
    130: "云游戏畅玩卡",
    131: "会员购盲盒券",
    200: "观影券",
  };
  const name = (t) => NAMES[t] || `type ${t}`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function cookie(name) {
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return m ? decodeURIComponent(m[1]) : "";
  }

  function csrf() {
    return cookie("bili_jct");
  }

  function uid() {
    return cookie("DedeUserID");
  }

  function monthKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }

  function readStore() {
    try {
      const value = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      return value && typeof value === "object" ? value : {};
    } catch {
      return {};
    }
  }

  function chargeConfig() {
    return {
      enabled: false,
      upMid: "",
      upName: "",
      settingsSeen: false,
      ...(readStore()[uid()] || {}),
    };
  }

  function saveChargeConfig(patch) {
    const store = readStore();
    store[uid()] = { ...chargeConfig(), ...patch };
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  }

  async function getList() {
    const res = await fetch(`${API}/my`, { credentials: "include" });
    const j = await res.json();
    if (j.code !== 0) throw new Error(`读取卡券失败：${j.code} ${j.message}`);
    return j.data;
  }

  async function receive(type, token) {
    const body = new URLSearchParams({ type: String(type), csrf: token });
    const res = await fetch(`${API}/receive`, {
      method: "POST",
      credentials: "include",
      body,
    });
    return res.json();
  }

  async function getWallet() {
    const res = await fetch(WALLET_API, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platformType: 3 }),
    });
    const j = await res.json();
    if (j.code !== 0 || !j.data) {
      throw new Error(`读取钱包失败：${j.code ?? j.errno} ${j.msg || j.showMsg || ""}`);
    }
    for (const key of ["couponBalance", "defaultBp", "iosBp"]) {
      if (!Number.isFinite(Number(j.data[key]))) {
        throw new Error(`钱包未返回可核对的 ${key}`);
      }
    }
    return j.data;
  }

  async function getUploader(mid) {
    const res = await fetch(`https://api.bilibili.com/x/web-interface/card?mid=${mid}`, {
      credentials: "include",
    });
    const j = await res.json();
    if (j.code !== 0 || !j.data?.card?.name) {
      throw new Error(j.message || "找不到这个 UP 主");
    }
    return j.data.card;
  }

  function summarize(data) {
    const items = (data.list || []).filter((x) => !SKIP.has(x.type));
    const todo = items.filter((x) => x.state === 0);
    const next = items
      .filter((x) => x.next_receive_days > 0)
      .map((x) => x.next_receive_days);
    return { todo, nextDays: next.length ? Math.min(...next) : null };
  }

  function dateAfter(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getMonth() + 1}/${d.getDate()}`;
  }

  async function claimAll() {
    const token = csrf();
    if (!token) return ["未登录（找不到 bili_jct）"];

    const data = await getList();
    if (!data.is_vip) return ["当前不是大会员"];

    const { todo, nextDays } = summarize(data);
    if (!todo.length) {
      return [nextDays ? `没有可领的卡券，最近一轮 ${nextDays} 天后` : "没有可领的卡券"];
    }

    const lines = [];
    for (const x of todo) {
      try {
        const r = await receive(x.type, token);
        if (r.code === 0) lines.push(`✅ ${name(x.type)}`);
        else if (r.code === 69801) lines.push(`☑️ ${name(x.type)}（已领过）`);
        else lines.push(`❌ ${name(x.type)}：${r.code} ${r.message}`);
      } catch (e) {
        lines.push(`❌ ${name(x.type)}：${e.message}`);
      }
      await sleep(400);
    }
    return lines;
  }

  function toast(lines) {
    const box = document.createElement("div");
    box.style.cssText =
      "position:fixed;left:16px;bottom:104px;z-index:99999;padding:10px 14px;" +
      "background:rgba(0,0,0,.82);color:#fff;font-size:13px;line-height:1.7;" +
      "border-radius:8px;white-space:pre-wrap;max-width:360px;cursor:pointer";
    box.textContent = lines.join("\n");
    box.title = "点击关闭";
    box.onclick = () => box.remove();
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 10000);
  }

  function parseMid(value) {
    const text = value.trim();
    const match = text.match(/^(?:https?:\/\/space\.bilibili\.com\/)?(\d+)(?:\/)?(?:[?#].*)?$/i);
    return match && !/^0+$/.test(match[1]) ? match[1] : "";
  }

  function openSettings() {
    if (document.getElementById("bili-charge-settings")) return;
    const config = chargeConfig();
    const overlay = document.createElement("div");
    overlay.id = "bili-charge-settings";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.45);" +
      "display:flex;align-items:center;justify-content:center";
    const panel = document.createElement("div");
    panel.style.cssText =
      "width:360px;max-width:calc(100vw - 32px);padding:22px;background:#fff;" +
      "color:#222;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,.25);" +
      "font-size:14px;line-height:1.6";

    const title = document.createElement("div");
    title.textContent = "每月 B 币券充电设置";
    title.style.cssText = "font-size:18px;font-weight:600;margin-bottom:14px";
    const input = document.createElement("input");
    input.value = config.upMid;
    input.placeholder = "UP 主 UID 或空间链接";
    input.style.cssText =
      "box-sizing:border-box;width:100%;padding:9px 10px;border:1px solid #ccc;" +
      "border-radius:6px;font-size:14px";
    const target = document.createElement("div");
    target.textContent = config.upName ? `当前目标：${config.upName}（UID ${config.upMid}）` : "尚未设置 UP 主";
    target.style.cssText = "min-height:22px;margin:7px 0 12px;color:#777;font-size:12px";

    const label = document.createElement("label");
    label.style.cssText = "display:flex;align-items:flex-start;gap:8px;cursor:pointer";
    const enabled = document.createElement("input");
    enabled.type = "checkbox";
    enabled.checked = config.enabled;
    enabled.style.marginTop = "4px";
    const explanation = document.createElement("span");
    explanation.textContent = "明确开启每月自动充电 5 B 币。仅在确认 B 币券余额足够时后台执行；无法确认时打开 UP 主空间，由你手动操作。";
    label.append(enabled, explanation);

    const error = document.createElement("div");
    error.style.cssText = "min-height:22px;margin-top:8px;color:#e45656;font-size:12px";
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;justify-content:flex-end;gap:10px;margin-top:12px";
    const cancel = document.createElement("button");
    cancel.textContent = "取消";
    const save = document.createElement("button");
    save.textContent = "保存";
    for (const button of [cancel, save]) {
      button.style.cssText = "padding:7px 16px;border:0;border-radius:6px;cursor:pointer";
    }
    cancel.style.background = "#eee";
    save.style.cssText += ";background:#fb7299;color:#fff";
    actions.append(cancel, save);
    panel.append(title, input, target, label, error, actions);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    input.focus();

    const close = () => {
      saveChargeConfig({ settingsSeen: true });
      overlay.remove();
    };
    cancel.onclick = close;
    overlay.onclick = (event) => {
      if (event.target === overlay) close();
    };
    save.onclick = async () => {
      error.textContent = "";
      const mid = parseMid(input.value);
      if (enabled.checked && !mid) {
        error.textContent = "请输入有效的 UP 主 UID 或 space.bilibili.com 空间链接";
        return;
      }
      save.disabled = true;
      save.textContent = "核对中…";
      try {
        let upName = "";
        if (mid) {
          const card = await getUploader(mid);
          upName = card.name;
        }
        saveChargeConfig({
          enabled: enabled.checked,
          upMid: mid,
          upName,
          settingsSeen: true,
        });
        overlay.remove();
        toast([enabled.checked ? `✅ 已开启每月充电：${upName}` : "已保存，后台自动充电已关闭"]);
        setTimeout(runAutoCharge, 500);
      } catch (e) {
        error.textContent = e.message;
        save.disabled = false;
        save.textContent = "保存";
      }
    };
  }

  function openUploader(config, month, reason) {
    saveChargeConfig({ lastRedirect: month, runningMonth: null });
    toast([`⚠️ ${reason}`, `正在打开 ${config.upName || "目标 UP 主"} 的空间，请核对充电状态`]);
    setTimeout(() => {
      location.assign(`https://space.bilibili.com/${config.upMid}/`);
    }, 1200);
  }

  async function runAutoCharge() {
    const config = chargeConfig();
    const month = monthKey();
    if (
      !uid() ||
      !csrf() ||
      !config.enabled ||
      !config.upMid ||
      config.lastDone === month ||
      config.lastRedirect === month
    ) return;
    if (config.runningMonth === month && Date.now() - config.runningAt < 10 * 60 * 1000) return;

    saveChargeConfig({ runningMonth: month, runningAt: Date.now() });
    let paymentSettled = false;
    try {
      const data = await getList();
      if (!data.is_vip) throw new Error("当前不是大会员");
      const coupon = (data.list || []).find((x) => x.type === 1);
      if (coupon?.state === 0) {
        const received = await receive(1, csrf());
        if (received.code !== 0 && received.code !== 69801) {
          throw new Error(`领取 B 币券失败：${received.message || received.code}`);
        }
        await sleep(800);
      }

      const before = await getWallet();
      if (Number(before.couponBalance) < 5) {
        throw new Error(`B 币券余额不足 5（当前 ${before.couponBalance}）`);
      }

      const body = new URLSearchParams({
        bp_num: "5",
        is_bp_remains_prior: "true",
        up_mid: config.upMid,
        otype: "up",
        oid: config.upMid,
        csrf: csrf(),
      });
      const res = await fetch(CHARGE_API, {
        method: "POST",
        credentials: "include",
        body,
      });
      const result = await res.json();
      if (result.code !== 0 || result.data?.status !== 4) {
        throw new Error(result.data?.msg || result.message || `充电失败（${result.code}）`);
      }
      paymentSettled = true;
      saveChargeConfig({ lastDone: month });

      await sleep(800);
      const after = await getWallet();
      const couponUsed = Number(before.couponBalance) - Number(after.couponBalance);
      const regularBalanceUnchanged =
        Number(before.defaultBp) === Number(after.defaultBp) &&
        Number(before.iosBp) === Number(after.iosBp);
      if (Math.abs(couponUsed - 5) > 0.0001 || !regularBalanceUnchanged) {
        throw new Error("充电后余额变化异常，请检查钱包明细");
      }
      saveChargeConfig({ runningMonth: null });
      toast([`✅ 已用 5 B 币券给 ${config.upName || `UID ${config.upMid}`} 充电`]);
    } catch (e) {
      if (paymentSettled) saveChargeConfig({ lastDone: month });
      openUploader(config, month, e.message);
    }
  }

  const btn = document.createElement("button");
  btn.textContent = "🎁 领卡券";
  btn.style.cssText =
    "position:fixed;left:16px;bottom:16px;z-index:99999;padding:8px 14px;" +
    "border:none;border-radius:18px;background:#fb7299;color:#fff;" +
    "font-size:14px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.2)";

  const settingsBtn = document.createElement("button");
  settingsBtn.textContent = "⚡ 充电设置";
  settingsBtn.style.cssText =
    "position:fixed;left:16px;bottom:60px;z-index:99999;padding:7px 12px;" +
    "border:none;border-radius:16px;background:#fff;color:#fb7299;" +
    "font-size:13px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.2)";
  settingsBtn.onclick = openSettings;

  // 阿卡林提示：平时几乎看不见，鼠标移到按钮或提示上才显形
  const hint = document.createElement("div");
  hint.style.cssText =
    "position:fixed;left:122px;bottom:24px;z-index:99999;font-size:12px;" +
    "color:#999;opacity:.18;transition:opacity .2s;pointer-events:auto;" +
    "white-space:nowrap;user-select:none";
  const reveal = (on) => () => (hint.style.opacity = on ? "1" : ".18");
  for (const el of [btn, hint]) {
    el.addEventListener("mouseenter", reveal(true));
    el.addEventListener("mouseleave", reveal(false));
  }

  async function refreshHint() {
    try {
      if (!csrf()) return (hint.textContent = "");
      const data = await getList();
      if (!data.is_vip) return (hint.textContent = "");
      const { todo, nextDays } = summarize(data);
      if (todo.length) hint.textContent = `可领 ${todo.length} 张`;
      else if (nextDays) hint.textContent = `下次 ${dateAfter(nextDays)}（${nextDays} 天后）`;
      else hint.textContent = "";
    } catch (e) {
      hint.textContent = "";
    }
  }

  btn.onclick = async () => {
    btn.disabled = true;
    btn.textContent = "领取中…";
    try {
      toast(await claimAll());
    } catch (e) {
      toast([`❌ ${e.message}`]);
    } finally {
      btn.disabled = false;
      btn.textContent = "🎁 领卡券";
      refreshHint();
    }
  };
  document.body.appendChild(btn);
  document.body.appendChild(settingsBtn);
  document.body.appendChild(hint);
  refreshHint();
  if (uid() && !chargeConfig().settingsSeen) openSettings();
  setTimeout(runAutoCharge, 1200);
})();
