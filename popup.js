document.addEventListener('DOMContentLoaded', function() {
  const input = document.getElementById('symbolInput');
  const suggestionsBox = document.getElementById('suggestions');
  const resultArea = document.getElementById('resultArea');
  const priceDisplay = document.getElementById('priceDisplay');
  const percentDisplay = document.getElementById('percentDisplay');
  const symbolDisplay = document.getElementById('symbolDisplay');
  const sourceBadge = document.getElementById('sourceBadge'); 
  const loadingMsg = document.getElementById('loadingMsg');
  const errorMsg = document.getElementById('errorMsg');
  const canvas = document.getElementById('klineChart');
  const ctx = canvas.getContext('2d');
  const timeBtns = document.querySelectorAll('.time-btn');
  const themeBtn = document.getElementById('themeBtn');
  const quickTags = document.querySelectorAll('.quick-tag');
  
  const hudEl = document.getElementById('chartHud');
  const elTime = document.getElementById('hudTime');
  const elOpen = document.getElementById('hudOpen');
  const elHigh = document.getElementById('hudHigh');
  const elLow = document.getElementById('hudLow');
  const elClose = document.getElementById('hudClose');
  const elChange = document.getElementById('hudChange');

  // --- 全局变量 ---
  let globalTickers = []; 
  
  let currentContext = {
    symbol: '',
    source: 'binance', 
    interval: '1h'
  };
  
  let allCandles = [];     
  let viewOffset = 0;      
  let VIEW_COUNT = 50;     
  const MIN_VIEW = 10;     
  const MAX_VIEW = 250; 

  let isDragging = false;
  let isResizingPrice = false;
  let startDragX = 0;
  let startDragY = 0;
  let lastOffset = 0;
  let lastMousePos = null; 
  let scaleY = 1.0; 

  const PADDING_TOP = 24;
  const PADDING_BOTTOM = 30; 
  const PRICE_AXIS_WIDTH = 60; 
  let logicalWidth = 0;
  let logicalHeight = 0;
  let isDark = localStorage.getItem('theme') !== 'light'; 

  function init() {
    applyTheme();
    setupCanvas();
    window.addEventListener('resize', () => { setupCanvas(); if(allCandles.length > 0) drawScene(lastMousePos); });
    themeBtn.addEventListener('click', toggleTheme);
    
    quickTags.forEach(tag => {
        tag.addEventListener('click', () => {
            input.value = tag.dataset.symbol;
            performSearch(tag.dataset.symbol);
        });
    });

    loadingMsg.textContent = "正在同步交易所列表...";
    
    Promise.all([
        fetch('https://api.binance.com/api/v3/ticker/24hr').then(r => r.json()).catch(()=>[]),
        fetch('https://api.bybit.com/v5/market/tickers?category=spot&limit=1000').then(r => r.json()).catch(()=>({result:{list:[]}})),
        fetch('https://api.bybit.com/v5/market/tickers?category=linear&limit=1000').then(r => r.json()).catch(()=>({result:{list:[]}}))
    ]).then(([binanceData, bybitSpotRes, bybitPerpRes]) => {
        
        const bList = Array.isArray(binanceData) ? binanceData : [];
        const bySpotList = (bybitSpotRes.result && bybitSpotRes.result.list) ? bybitSpotRes.result.list : [];
        const byPerpList = (bybitPerpRes.result && bybitPerpRes.result.list) ? bybitPerpRes.result.list : [];

        const binanceClean = bList.filter(i => i.symbol.endsWith('USDT')).map(i => ({
            symbol: i.symbol,
            price: i.lastPrice,
            change: i.priceChangePercent,
            source: 'binance'
        }));

        const bybitSpotClean = bySpotList.filter(i => i.symbol.endsWith('USDT')).map(i => ({
            symbol: i.symbol,
            price: i.lastPrice,
            change: (parseFloat(i.price24hPcnt) * 100).toFixed(2),
            source: 'bybit_spot'
        }));

        const bybitPerpClean = byPerpList.filter(i => i.symbol.endsWith('USDT')).map(i => ({
            symbol: i.symbol,
            price: i.lastPrice,
            change: (parseFloat(i.price24hPcnt) * 100).toFixed(2),
            source: 'bybit_perp'
        }));

        const map = new Map();
        binanceClean.forEach(item => map.set(item.symbol, item));
        bybitSpotClean.forEach(item => { if(!map.has(item.symbol)) map.set(item.symbol, item); });
        bybitPerpClean.forEach(item => { if(!map.has(item.symbol)) map.set(item.symbol, item); });

        globalTickers = Array.from(map.values());
        
        loadingMsg.classList.add('hidden');
        input.focus();
    }).catch(err => {
        console.error(err);
        loadingMsg.textContent = "网络初始化失败";
    });
  }

  // --- 核心搜索 ---
  async function performSearch(query) {
    const q = query.trim().toUpperCase();
    if (!q) return;

    resetUI();
    loadingMsg.classList.remove('hidden');
    loadingMsg.textContent = `Searching "${q}"...`;

    const targetSymbol = q + 'USDT';

    const localTarget = globalTickers.find(t => t.symbol === targetSymbol);
    if (localTarget) {
        loadData(localTarget);
        return;
    }

    loadingMsg.textContent = `列表未收录，精准查询 Bybit 现货...`;
    try {
        const res = await fetch(`https://api.bybit.com/v5/market/tickers?category=spot&symbol=${targetSymbol}`);
        const json = await res.json();
        if (json.retCode === 0 && json.result.list && json.result.list.length > 0) {
            const item = json.result.list[0];
            loadData({
                symbol: item.symbol,
                price: item.lastPrice,
                change: (parseFloat(item.price24hPcnt) * 100).toFixed(2),
                source: 'bybit_spot'
            });
            return;
        }
    } catch (e) {}

    loadingMsg.textContent = `现货未收录，查询 Bybit 合约...`;
    try {
        const res = await fetch(`https://api.bybit.com/v5/market/tickers?category=linear&symbol=${targetSymbol}`);
        const json = await res.json();
        if (json.retCode === 0 && json.result.list && json.result.list.length > 0) {
            const item = json.result.list[0];
            loadData({
                symbol: item.symbol,
                price: item.lastPrice,
                change: (parseFloat(item.price24hPcnt) * 100).toFixed(2),
                source: 'bybit_perp'
            });
            return;
        }
    } catch (e) {}

    loadingMsg.classList.add('hidden');
    errorMsg.textContent = `未找到 "${q}" (Binance/Bybit 均无)`;
    errorMsg.classList.remove('hidden');
  }

  function loadData(data) {
    currentContext = {
        source: data.source,
        symbol: data.symbol,
        interval: '1h'
    };

    updateSourceBadge(data.source);
    
    const price = parseFloat(data.price);
    const percent = parseFloat(data.change).toFixed(2);
    const isUp = percent >= 0;
    
    // [修改] 使用主价格专用格式化
    priceDisplay.textContent = fmtMain(price);
    
    let displayName = data.symbol.replace('USDT', '');
    if (data.source === 'bybit_perp') displayName += ' (Perp)';
    symbolDisplay.textContent = displayName;
    
    percentDisplay.textContent = `${isUp?'+':''}${percent}%`;
    percentDisplay.className = `badge ${isUp?'bg-green-soft':'bg-red-soft'}`;
    priceDisplay.style.color = isUp ? '#2ebd85' : '#f6465d';
    
    resultArea.classList.remove('hidden');
    loadingMsg.classList.add('hidden');
    
    setupCanvas();
    fetchKlines();
  }

  function updateSourceBadge(source) {
    let text = source;
    if (source === 'binance') text = 'BINANCE';
    if (source === 'bybit_spot') text = 'BYBIT SPOT';
    if (source === 'bybit_perp') text = 'BYBIT PERP';

    sourceBadge.textContent = text;
    sourceBadge.className = 'source-badge';
    sourceBadge.classList.remove('hidden');
    
    if (source === 'binance') {
        sourceBadge.classList.add('badge-binance');
        sourceBadge.style.backgroundColor = ''; sourceBadge.style.color = ''; sourceBadge.style.border = '';
    } else {
        sourceBadge.classList.remove('badge-binance');
        sourceBadge.style.backgroundColor = '#171a20'; 
        sourceBadge.style.color = '#f0b90b'; 
        sourceBadge.style.border = '1px solid #333';
    }
  }

  function resetUI() {
    resultArea.classList.add('hidden');
    errorMsg.classList.add('hidden');
    suggestionsBox.classList.add('hidden');
  }

  // --- K 线获取 ---
  function fetchKlines() {
    if (currentContext.source === 'binance') {
        fetchBinanceKlines();
    } else if (currentContext.source.includes('bybit')) {
        fetchBybitKlines();
    }
  }

  function fetchBinanceKlines() {
    const url = `https://api.binance.com/api/v3/klines?symbol=${currentContext.symbol}&interval=${currentContext.interval}&limit=500`;
    initChartState();
    ctx.fillText(`Loading Binance...`, logicalWidth/2, logicalHeight/2);

    fetch(url).then(r => r.json()).then(data => {
        allCandles = data.map(d => ({
            time: d[0],
            open: parseFloat(d[1]),
            high: parseFloat(d[2]),
            low: parseFloat(d[3]),
            close: parseFloat(d[4]),
            vol: parseFloat(d[5])
        }));
        renderChart();
    }).catch(err => {
        ctx.clearRect(0,0,logicalWidth, logicalHeight);
        ctx.fillText("Error", logicalWidth/2, logicalHeight/2);
    });
  }

  function fetchBybitKlines() {
    initChartState();
    ctx.fillText(`Loading Bybit...`, logicalWidth/2, logicalHeight/2);

    let i = currentContext.interval;
    if (i === '1m') i = '1';
    if (i === '5m') i = '5';
    if (i === '15m') i = '15';
    if (i === '30m') i = '30';
    if (i === '1h') i = '60';
    if (i === '4h') i = '240';
    if (i === '1d') i = 'D';
    if (i === '1w') i = 'W';
    if (i === '1M') i = 'M';

    const cat = currentContext.source === 'bybit_spot' ? 'spot' : 'linear';
    const url = `https://api.bybit.com/v5/market/kline?category=${cat}&symbol=${currentContext.symbol}&interval=${i}&limit=500`;

    fetch(url).then(r => r.json()).then(res => {
        if (res.retCode === 0 && res.result && res.result.list) {
            const list = res.result.list;
            allCandles = list.map(d => ({
                time: parseInt(d[0]),
                open: parseFloat(d[1]),
                high: parseFloat(d[2]),
                low: parseFloat(d[3]),
                close: parseFloat(d[4]),
                vol: parseFloat(d[5])
            })).reverse();
            renderChart();
        } else {
            throw new Error("No data");
        }
    }).catch(err => {
        console.error(err);
        ctx.clearRect(0,0,logicalWidth, logicalHeight);
        ctx.fillText("No Data", logicalWidth/2, logicalHeight/2);
    });
  }

  function initChartState() {
    viewOffset = 0; VIEW_COUNT = 50; scaleY = 1.0; 
    ctx.clearRect(0,0, logicalWidth, logicalHeight);
    ctx.fillStyle = isDark ? "#787b86" : "#999";
    ctx.font = "14px Arial";
    ctx.textAlign = "center";
  }

  function renderChart() {
      drawScene(null);
      hudEl.classList.remove('hidden');
      if(allCandles.length > 0) updateHud(allCandles[allCandles.length - 1]);
  }

  // --- 交互 & 绘图 ---
  timeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      if(!currentContext.symbol) return;
      timeBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentContext.interval = btn.dataset.interval;
      fetchKlines();
    });
  });

  function setupCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0) return;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    logicalWidth = rect.width;
    logicalHeight = rect.height;
  }

  function toggleTheme() {
    isDark = !isDark;
    localStorage.setItem('theme', isDark ? 'dark' : 'light');
    applyTheme();
    if(allCandles.length > 0) drawScene(lastMousePos);
  }

  function applyTheme() {
    document.body.setAttribute('data-theme', isDark ? 'dark' : 'light');
    themeBtn.textContent = isDark ? '☀️' : '🌙'; 
  }

  function drawScene(mousePos) {
    if (allCandles.length === 0) return;

    const gridColor = isDark ? '#2a2e39' : '#e6e6e6';
    const textColor = isDark ? '#787b86' : '#888888';
    const crosshairColor = isDark ? '#ffffff' : '#555555';
    const crosshairBg = isDark ? '#363a45' : '#ffffff';
    const crosshairText = isDark ? '#ffffff' : '#333333';

    const W = logicalWidth;
    const H = logicalHeight;
    const chartW = W - PRICE_AXIS_WIDTH;
    const contentH = H - PADDING_TOP - PADDING_BOTTOM;
    const priceH = contentH * 0.75;
    const volH = contentH * 0.25;
    const priceAreaBottom = PADDING_TOP + priceH;
    const volAreaBottom = H - PADDING_BOTTOM; 

    const total = allCandles.length;
    let endIdx = total - viewOffset;
    let startIdx = endIdx - VIEW_COUNT;
    if (endIdx > total) endIdx = total;
    if (startIdx < 0) startIdx = 0;
    const visibleData = allCandles.slice(startIdx, endIdx);

    let targetCandle = visibleData[visibleData.length - 1];
    if (mousePos && mousePos.x < chartW) {
        const idx = Math.floor(mousePos.x / (chartW / visibleData.length));
        if (idx >= 0 && idx < visibleData.length) targetCandle = visibleData[idx];
    }

    ctx.clearRect(0, 0, W, H);

    let maxPrice = -Infinity, minPrice = Infinity, maxVol = -Infinity;
    let highestCandleIndex = -1, lowestCandleIndex = -1;
    visibleData.forEach((c, i) => {
      if (c.high > maxPrice) { maxPrice = c.high; highestCandleIndex = i; }
      if (c.low < minPrice) { minPrice = c.low; lowestCandleIndex = i; }
      if (c.vol > maxVol) maxVol = c.vol;
    });
    
    const rawRange = maxPrice - minPrice;
    const basePadding = rawRange * 0.25 || (maxPrice * 0.01) || 1; 
    const midPrice = (maxPrice + minPrice) / 2;
    const halfRange = (rawRange + 2 * basePadding) / 2;
    const finalHalfRange = halfRange / scaleY; 
    const drawMax = midPrice + finalHalfRange;
    const drawMin = midPrice - finalHalfRange;
    const priceRange = drawMax - drawMin;

    const getY_Price = (price) => PADDING_TOP + (1 - (price - drawMin) / priceRange) * priceH;
    const getH_Vol = (v) => (v / maxVol) * volH * 0.95;
    const candleWidth = chartW / visibleData.length; 
    const barWidth = candleWidth * 0.7;

    ctx.save(); ctx.lineWidth = 1; ctx.strokeStyle = gridColor; ctx.setLineDash([3, 3]); 
    ctx.fillStyle = textColor; ctx.font = "10px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "right"; ctx.textBaseline = "middle";

    const targetTicks = 5; 
    let roughStep = priceRange / (targetTicks - 1);
    const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
    const normalizedStep = roughStep / magnitude;
    let niceStep;
    if (normalizedStep < 1.5) niceStep = 1 * magnitude;
    else if (normalizedStep < 3.5) niceStep = 2 * magnitude;
    else if (normalizedStep < 7.5) niceStep = 5 * magnitude;
    else niceStep = 10 * magnitude;
    const startTick = Math.floor(drawMin / niceStep) * niceStep;
    
    for (let p = startTick; p <= drawMax + niceStep; p += niceStep) {
        if (p < drawMin || p > drawMax) continue;
        const yPos = getY_Price(p);
        ctx.beginPath(); ctx.moveTo(0, yPos); ctx.lineTo(chartW, yPos); ctx.stroke();
        ctx.save(); ctx.setLineDash([]); ctx.fillText(fmtP(p), W - 2, yPos); ctx.restore();
    }
    ctx.beginPath(); ctx.moveTo(0, priceAreaBottom); ctx.lineTo(chartW, priceAreaBottom);
    ctx.strokeStyle = gridColor; ctx.setLineDash([]); ctx.stroke();

    ctx.textAlign = "center"; ctx.textBaseline = "top";
    const minLabelPixelSpacing = 100; let lastLabelX = -999;
    visibleData.forEach((c, i) => {
        const xCenter = i * candleWidth + candleWidth / 2;
        if (xCenter - lastLabelX < minLabelPixelSpacing || xCenter < 20) return;
        ctx.beginPath(); ctx.strokeStyle = gridColor; ctx.setLineDash([3, 3]);
        ctx.moveTo(xCenter, PADDING_TOP); ctx.lineTo(xCenter, H - PADDING_BOTTOM); ctx.stroke();
        ctx.save(); ctx.setLineDash([]);
        const isLargePeriod = ['1d','1w','1M'].includes(currentContext.interval);
        const timeStr = formatTime(c.time, currentContext.interval, false, isLargePeriod);
        ctx.fillText(timeStr, xCenter, H - PADDING_BOTTOM + 6); ctx.restore();
        lastLabelX = xCenter;
    });
    ctx.restore(); 

    ctx.lineWidth = candleWidth > 6 ? 1.5 : 1; 
    visibleData.forEach((c, i) => {
      const xCenter = i * candleWidth + candleWidth / 2; const xLeft = xCenter - barWidth / 2;
      const isUp = c.close >= c.open; const color = isUp ? '#2ebd85' : '#f6465d';
      ctx.fillStyle = color; ctx.strokeStyle = color;
      
      const yOpen = getY_Price(c.open); const yClose = getY_Price(c.close);
      const yHigh = getY_Price(c.high); const yLow = getY_Price(c.low);
      
      ctx.beginPath(); ctx.moveTo(xCenter, yHigh); ctx.lineTo(xCenter, yLow); ctx.stroke();
      let h = Math.abs(yOpen - yClose); if (h < 1) h = 1;
      ctx.fillRect(xLeft, Math.min(yOpen, yClose), barWidth, h);

      const vH = getH_Vol(c.vol); const vY = volAreaBottom - vH;
      ctx.globalAlpha = 0.5; ctx.fillRect(xLeft, vY, barWidth, vH); ctx.globalAlpha = 1.0;
    });

    if (targetCandle) {
        ctx.save(); ctx.font = "10px sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "top";
        const volValStr = fmtVol(targetCandle.vol);
        const isUp = targetCandle.close >= targetCandle.open;
        ctx.fillStyle = textColor; ctx.fillText("Vol", 4, priceAreaBottom + 4);
        const labelWidth = ctx.measureText("Vol").width + 4;
        ctx.fillStyle = isUp ? '#2ebd85' : '#f6465d'; ctx.fillText(volValStr, 4 + labelWidth, priceAreaBottom + 4);
        ctx.restore();
    }

    const drawMM = (price, index, isMax) => {
        if(index < 0 || price > drawMax || price < drawMin) return;
        const x = index * candleWidth + candleWidth / 2; const y = getY_Price(price);
        ctx.font = "10px sans-serif"; ctx.fillStyle = textColor; ctx.textBaseline = "middle";
        const text = fmtP(price); const padding = 5;
        if (x > chartW / 2) { ctx.textAlign = "right"; ctx.fillText(text + " →", x - padding, y); } 
        else { ctx.textAlign = "left"; ctx.fillText("← " + text, x + padding, y); }
    };
    drawMM(maxPrice, highestCandleIndex, true); drawMM(minPrice, lowestCandleIndex, false);

    if (isDragging || isResizingPrice || !mousePos || mousePos.x >= chartW) return;
    const idx = Math.floor(mousePos.x / candleWidth);
    if (idx >= 0 && idx < visibleData.length) {
        const t = visibleData[idx];
        const xCenter = idx * candleWidth + candleWidth / 2;
        const yClose = getY_Price(t.close);
        
        ctx.beginPath(); ctx.setLineDash([4, 4]); ctx.strokeStyle = crosshairColor; ctx.lineWidth = 1;
        ctx.moveTo(xCenter, PADDING_TOP); ctx.lineTo(xCenter, H - PADDING_BOTTOM); 
        if (mousePos.y < priceAreaBottom) { ctx.moveTo(0, mousePos.y); ctx.lineTo(chartW, mousePos.y); }
        else { ctx.moveTo(0, yClose); ctx.lineTo(chartW, yClose); }
        ctx.stroke(); ctx.setLineDash([]); 

        const timeStr = formatTime(t.time, currentContext.interval, true);
        ctx.font = "11px sans-serif"; const timeW = ctx.measureText(timeStr).width + 12;
        let lX = xCenter - timeW/2; if(lX<0)lX=0; if(lX+timeW>chartW)lX=chartW-timeW;
        ctx.fillStyle = crosshairBg; ctx.fillRect(lX, H - PADDING_BOTTOM + 1, timeW, 20);
        if(!isDark){ctx.strokeStyle="#ccc";ctx.strokeRect(lX, H - PADDING_BOTTOM + 1, timeW, 20);}
        ctx.fillStyle = crosshairText; ctx.textAlign="center"; ctx.textBaseline="middle"; ctx.fillText(timeStr, lX+timeW/2, H-PADDING_BOTTOM+11);

        const pStr = fmtP(t.close); const pW = ctx.measureText(pStr).width + 12;
        ctx.fillStyle = "#2962ff";
        let lY = yClose; let lText = pStr;
        if(mousePos.y < priceAreaBottom) {
            const mPrice = drawMin + (1-(mousePos.y-PADDING_TOP)/priceH)*priceRange;
            lText = fmtP(mPrice); lY = mousePos.y; ctx.fillStyle="#555";
        }
        ctx.fillRect(W-pW, lY-10, pW, 20); ctx.fillStyle="#fff"; ctx.textAlign="right"; ctx.fillText(lText, W-6, lY);
        
        if(mousePos.y < priceAreaBottom) {
            ctx.fillStyle = "#2962ff"; ctx.fillRect(W-pW, yClose-10, pW, 20);
            ctx.fillStyle="#fff"; ctx.fillText(pStr, W-6, yClose);
        }
        updateHud(t);
    }
  }

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault(); 
    const zoomSpeed = Math.max(1, Math.floor(VIEW_COUNT * 0.1));
    if (e.deltaY < 0) VIEW_COUNT = Math.max(MIN_VIEW, VIEW_COUNT - zoomSpeed);
    else VIEW_COUNT = Math.min(MAX_VIEW, VIEW_COUNT + zoomSpeed);
    if(VIEW_COUNT > allCandles.length) VIEW_COUNT = allCandles.length;
    drawScene(lastMousePos);
  }, { passive: false });

  canvas.addEventListener('mousedown', (e) => {
    if(allCandles.length === 0) return;
    const x = e.clientX - canvas.getBoundingClientRect().left;
    if (x < logicalWidth - PRICE_AXIS_WIDTH) {
        isDragging = true; startDragX = e.clientX; lastOffset = viewOffset; canvas.classList.add('dragging');
    } else {
        isResizingPrice = true; startDragY = e.clientY; lastScaleY = scaleY; document.body.style.cursor = 'ns-resize'; 
    }
  });

  canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left; const y = e.clientY - rect.top;
    if (!isDragging && !isResizingPrice) {
        canvas.style.cursor = (x >= logicalWidth - PRICE_AXIS_WIDTH) ? 'ns-resize' : 'grab';
    }
    lastMousePos = {x, y};
    if (isDragging) {
        const diffX = e.clientX - startDragX;
        const candleW = (logicalWidth - PRICE_AXIS_WIDTH) / VIEW_COUNT;
        const diffC = Math.round(diffX / candleW); 
        let newO = lastOffset + diffC;
        if (newO < 0) newO = 0; if (newO > allCandles.length - VIEW_COUNT) newO = allCandles.length - VIEW_COUNT;
        if (newO !== viewOffset) { viewOffset = newO; drawScene(null); }
    } else if (isResizingPrice) {
        const diffY = startDragY - e.clientY; 
        let newS = lastScaleY + (diffY * 0.005);
        if (newS < 0.1) newS = 0.1; if (newS > 10) newS = 10;
        scaleY = newS; drawScene(null); 
    } else {
      drawScene({x, y});
    }
  });

  const endAction = () => {
    if(isDragging) { isDragging = false; canvas.classList.remove('dragging'); drawScene(lastMousePos); }
    if(isResizingPrice) { isResizingPrice = false; document.body.style.cursor = 'default'; drawScene(lastMousePos); }
  };
  canvas.addEventListener('mouseup', endAction); canvas.addEventListener('mouseleave', endAction);
  canvas.addEventListener('dblclick', (e) => {
    if (e.clientX - canvas.getBoundingClientRect().left >= logicalWidth - PRICE_AXIS_WIDTH) { scaleY = 1.0; drawScene(lastMousePos); }
  });

  // --- 格式化函数 (Updated) ---
  
  // [新增] 专门给最上面的大字用：不使用科学计数法，最多保留10位小数
  const fmtMain = (p) => {
      if (!p) return "0.00";
      if (p < 1) {
           let s = p.toFixed(10);
           // 去掉末尾的0
           return s.replace(/\.?0+$/, "");
      }
      return p.toFixed(2);
  };

  // [修改] 通用格式化：小数字依然保留科学计数法(用于OHLC/刻度)，大数字常规显示
  const fmtP = (p) => {
      if (!p) return "0.00";
      if (p < 0.000001) return p.toExponential(4);
      if (p < 0.001) return p.toFixed(6);
      if (p < 1) return p.toFixed(4);
      if (p > 1000) return p.toFixed(1);
      return p.toFixed(2);
  };

  const fmtVol = (v) => {
    if (!v) return '0';
    if (v >= 1000000) return (v / 1000000).toFixed(2) + 'M';
    if (v >= 1000) return (v / 1000).toFixed(2) + 'K';
    return v.toFixed(2);
  };

  // [关键修改] 根据数字长度动态调整 OHLC 字号
  function updateHud(c) {
    if (!c) return;
    
    // 获取格式化后的字符串 (OHLC用 fmtP)
    const str = fmtP(c.close);
    let len = 0;
    
    // 如果用了科学计数法，视为"短"，用默认12px
    if (str.includes('e')) {
        len = 0; 
    } else {
        // 计算去掉小数点后的纯数字位数
        len = str.replace('.', '').length;
    }

    // 重置所有大小类
    hudEl.classList.remove('fs-10', 'fs-11');
    
    // 应用逻辑
    if (len > 6) {
        hudEl.classList.add('fs-10'); // > 6位 -> 10px
    } else if (len === 6) {
        hudEl.classList.add('fs-11'); // = 6位 -> 11px
    }
    // < 6位 -> 默认 12px (无类)

    elTime.textContent = formatTime(c.time, currentContext.interval, true);
    elOpen.textContent = fmtP(c.open); elHigh.textContent = fmtP(c.high);
    elLow.textContent = fmtP(c.low); elClose.textContent = fmtP(c.close);
    
    const changeP = ((c.close - c.open) / c.open) * 100;
    const isUp = changeP >= 0;
    elChange.textContent = (isUp ? '+' : '') + changeP.toFixed(2) + '%';
    elChange.style.color = isUp ? '#2ebd85' : '#f6465d';

    const color = isUp ? '#2ebd85' : '#f6465d';
    elClose.style.color = color; elOpen.parentElement.style.color = color;
  }

  function formatTime(ts, interval, full = false, forceDate = false) {
    const d = new Date(ts);
    const M = (d.getMonth()+1).toString().padStart(2,'0'); const D = d.getDate().toString().padStart(2,'0');
    const h = d.getHours().toString().padStart(2,'0'); const m = d.getMinutes().toString().padStart(2,'0');
    if (full) return `${M}-${D} ${h}:${m}`;
    if (forceDate || interval.endsWith('d') || interval.endsWith('w')) return `${M}-${D}`;
    return `${h}:${m}`;
  }

  function displayResult(ticker) {
    currentContext = { source: 'binance', symbol: ticker.symbol, interval: '1h' };
    updateSourceBadge('BINANCE');
    
    const price = parseFloat(ticker.price);
    const percent = parseFloat(ticker.change).toFixed(2);
    const isUp = percent >= 0;
    
    // [修改] 使用新的 fmtMain 格式化主价格
    priceDisplay.textContent = fmtMain(price);
    
    symbolDisplay.textContent = ticker.symbol.replace('USDT', '');
    percentDisplay.textContent = `${isUp?'+':''}${percent}%`;
    percentDisplay.className = `badge ${isUp?'bg-green-soft':'bg-red-soft'}`;
    priceDisplay.style.color = isUp ? '#2ebd85' : '#f6465d';
    
    resultArea.classList.remove('hidden');
    suggestionsBox.classList.add('hidden');
    input.value = ticker.symbol.replace('USDT', '');
    
    setupCanvas();
    fetchKlines();
  }

  input.addEventListener('input', function() {
    const q = this.value.toUpperCase().trim();
    suggestionsBox.innerHTML = '';
    if (!q) { suggestionsBox.classList.add('hidden'); return; }
    const matches = globalTickers.filter(t => t.symbol.startsWith(q)).slice(0, 5);
    if (matches.length > 0) {
      suggestionsBox.classList.remove('hidden');
      matches.forEach(t => {
        const li = document.createElement('li');
        let sourceName = 'BINANCE';
        if(t.source === 'bybit_spot') sourceName = 'BYBIT SPOT';
        if(t.source === 'bybit_perp') sourceName = 'BYBIT PERP';
        li.innerHTML = `<span>${t.symbol.replace('USDT','')} <small style="color:#888">(${sourceName})</small></span> <span>${fmtP(parseFloat(t.price))}</span>`;
        li.addEventListener('click', () => {
            input.value = t.symbol.replace('USDT','');
            loadData(t);
        });
        suggestionsBox.appendChild(li);
      });
    } else {
      suggestionsBox.classList.add('hidden');
    }
  });
  
  input.addEventListener('keypress', (e) => { if (e.key === 'Enter') performSearch(input.value); });
  document.addEventListener('click', (e) => { if (e.target !== input && e.target !== suggestionsBox) suggestionsBox.classList.add('hidden'); });

  init();
});