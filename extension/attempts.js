// Shared by the queue, the paper reader and the extension's results window.
(() => {
  function parse(text) {
    const s = text.normalize('NFKC').replace(/\s/g,'');
    const numbers = re => [...s.matchAll(re)].map(m=>Number(m[1]));
    const remaining = numbers(/(?:(?:剩余|还剩)(?:可用)?(?:考试|补考|重考|答题)(?:机会|次数)?|还可(?:参加)?(?:考试|补考|重考|再考|答题)|(?:考试|补考|重考)(?:机会|次数)?剩余(?:次数)?|剩余可考次数):?(\d{1,3})(?![\d分秒天时小.:])/g);
    remaining.push(...numbers(/(?:剩余|还有|还剩):?(\d{1,3})次(?:考试|补考|重考)/g));
    const totals = numbers(/(?:总考试次数|考试总次数|考试次数上限|最多(?:可)?(?:参加)?考试|共可(?:参加)?考试|考试机会共):?(\d{1,3})(?!\d)/g);
    const used = numbers(/(?:已考(?:试)?(?:次数)?|已使用(?:考试)?次数):?(\d{1,3})(?!\d)/g);
    for (const m of s.matchAll(/((?:剩余|还剩)(?:可用)?)?(?:已考次数|考试次数|已用次数):?(\d{1,3})\/(\d{1,3})(?!\d)/g)) {
      if (!m[1]) used.push(Number(m[2]));
      totals.push(Number(m[3]));
    }
    if (/考试机会已用完|考试次数已用尽|无剩余考试机会|考试次数已达上限/.test(s)) remaining.push(0);
    const unique = nums => new Set(nums).size===1 ? nums[0] : null;
    const total = unique(totals), taken = unique(used);
    if (total!==null && taken!==null) remaining.push(total-taken);
    const left = unique(remaining);
    const unlimited = /考试(?:机会|次数)(?:为|:)?(?:不限|无限次)/.test(s);
    const conflict = new Set(remaining).size>1 || new Set(totals).size>1 || new Set(used).size>1 ||
      left<0 || (total!==null && left>total) || (unlimited && (total!==null || left!==null));
    if (unlimited && !conflict) return {total:null,remaining:null,conflict:false,unlimited:true};
    return {total,remaining:conflict ? null : left,conflict};
  }
  function label(value) {
    if (value?.unlimited) return '考试机会不限次数';
    return '考试机会'+(value?.total!=null ? '共 '+value.total+' 次，' : ' · ')+
      (value?.conflict ? '次数不一致' : value?.remaining!=null ? '剩余 '+value.remaining+' 次' : '剩余次数未知');
  }
  globalThis.examAttempts = {parse,label};
})();
