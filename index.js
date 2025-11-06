require('dotenv').config()
const express = require('express')
const http = require('http')
const { Server } = require('socket.io')
const axios = require('axios')
const cors = require('cors')
const Sentiment = require('sentiment')
const sentiment = new Sentiment()
const app = express()
app.use(cors())
app.use(express.json())
const server = http.createServer(app)
const io = new Server(server, { cors: { origin: '*' } })
const PORT = process.env.PORT || 4000
const TWELVE = process.env.TWELVE_API_KEY
const NEWSAPI = process.env.NEWSAPI_KEY
const WHALE = process.env.WHALEALERT_API

// Simple indicator helpers
function sma(values, period){
  if(values.length < period) return null
  const slice = values.slice(-period)
  return slice.reduce((a,b)=>a+b,0)/period
}
function ema(values, period){
  if(values.length < period) return null
  const k = 2/(period+1)
  let ema = values[values.length-period]
  for(let i=values.length-period+1;i<values.length;i++){
    ema = values[i]*k + ema*(1-k)
  }
  return ema
}
function rsi(values, period=14){
  if(values.length < period+1) return null
  let gains=0, losses=0
  for(let i=values.length-period;i<values.length;i++){
    const diff = values[i]-values[i-1]
    if(diff>0) gains+=diff; else losses+=Math.abs(diff)
  }
  const rs = gains/(losses||1)
  return 100 - (100/(1+rs))
}
function macd(values, fast=12, slow=26, signal=9){
  if(values.length < slow+signal) return null
  const emaFast = ema(values, fast)
  const emaSlow = ema(values, slow)
  if(emaFast==null || emaSlow==null) return null
  const macdLine = emaFast - emaSlow
  // signal line compute naive using last 'signal' values of macd approx
  return macdLine
}

// Fetch recent closing prices from Twelve Data (candles)
async function fetchPrices(symbol, interval='1min', count=100){
  if(!TWELVE) return null
  try{
    const s = encodeURIComponent(symbol)
    const url = `https://api.twelvedata.com/time_series?symbol=${s}&interval=${interval}&outputsize=${count}&format=JSON&apikey=${TWELVE}`
    const r = await axios.get(url)
    if(r.data && r.data.values){
      return r.data.values.map(v=>parseFloat(v.close)).reverse()
    }
  }catch(e){ console.error('fetchPrices err',e.message) }
  return null
}

// News sentiment quick check
async function fetchNewsSentiment(query='cryptocurrency'){
  if(!NEWSAPI) return 0
  try{
    const url = `https://newsapi.org/v2/everything?q=${encodeURIComponent(query)}&pageSize=5&apiKey=${NEWSAPI}`
    const r = await axios.get(url)
    const articles = r.data.articles || []
    let total=0
    for(const a of articles){
      const s = sentiment.analyze((a.title||'') + ' ' + (a.description||''))
      total += s.score
    }
    return articles.length ? total/articles.length : 0
  }catch(e){ return 0 }
}

// Whale alert placeholder (simple magnitude detector)
async function fetchWhalePressure(symbol='BTC'){
  if(!WHALE) return 0
  // In production call WhaleAlert or onchain provider
  return 0
}

// Core scoring
async function computeSignalForPair(pair){
  // pair examples: EUR/USD, BTC/USD, BTC/USDT
  const prices = await fetchPrices(pair.includes('/')? pair.replace('/','/') : pair, '1min', 100)
  if(!prices || prices.length<30) return null
  const current = prices[prices.length-1]
  const r = rsi(prices,14)
  const m = macd(prices)
  const emaShort = ema(prices,12)
  const emaLong = ema(prices,26)
  let score = 50 // neutral
  // technical contributions
  if(r!=null){ if(r<30) score +=20; else if(r<45) score +=10; else if(r>70) score -=20; else if(r>60) score -=10 }
  if(m!=null){ if(m>0) score +=10; else score -=10 }
  if(emaShort && emaLong){ if(emaShort>emaLong) score +=10; else score -=10 }
  // news
  const newsScore = await fetchNewsSentiment(pair.split('/')[0])
  score += Math.max(Math.min(Math.round(newsScore*2),10),-10)
  // whale pressure
  const whale = await fetchWhalePressure(pair.split('/')[0])
  score += Math.max(Math.min(Math.round(whale*5),10),-10)
  // clamp
  if(score>100) score=100
  if(score<0) score=0
  let signal='HOLD', strength='NEUTRAL', reason=''
  if(score>=70){ signal='BUY'; strength='STRONG'; reason='Technical + News' }
  else if(score>=55){ signal='BUY'; strength='WEAK'; reason='Technical' }
  else if(score<=30){ signal='SELL'; strength='STRONG'; reason='Technical' }
  else if(score<=45){ signal='SELL'; strength='WEAK'; reason='Technical' }
  else { signal='HOLD'; strength='NEUTRAL'; reason='Mixed signals' }
  return { pair, score, signal, strength, reason, current, ts: Date.now() }
}

// Periodically compute signals for a short list
const tracked = ['EUR/USD','BTC/USDT','ETH/USDT','GBP/USD']
setInterval(async ()=>{
  for(const p of tracked){
    try{
      const sig = await computeSignalForPair(p)
      if(sig) io.emit('signal', sig)
    }catch(e){ console.error('sig err', e.message) }
  }
}, 15000) // every 15s

app.get('/', (req,res)=> res.send({ ok: true, tracked }))
app.get('/signals', async (req,res)=>{
  const out = []
  for(const p of tracked){
    const s = await computeSignalForPair(p)
    if(s) out.push(s)
  }
  res.send(out)
})

io.on('connection', socket=>{
  console.log('client connected', socket.id)
})

server.listen(PORT, ()=> console.log('Borsattk backend listening on', PORT))
