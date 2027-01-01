/* The chart, the HTML table and the CSV all use the same dated rows. */
(() => {
  const $ = id => document.getElementById(id);
  const rows = JSON.parse($('series').textContent);
  const kind = document.body.dataset.chart, gold = kind === 'gold-etf-flows', compare = kind === 'm2-vs-bitcoin';
  const unit = document.body.dataset.unit;
  const annual = new Map(rows.map(row=>[row[0],row[1]]));
  const svg = d3.select('#plot svg'), rail = $('month');
  const mint = '#8cf2c8', amber = '#ffca81', red = '#f3947c', colors = [mint,'#90bff2',amber,'#c8abed'];
  const fmt = m => new Date(m+'-01T12:00:00Z').toLocaleDateString('en-US',{month:'short',year:'numeric',timeZone:'UTC'});
  const signed = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2)+'%';
  const trillions = v => '$'+v.toFixed(2)+'T';
  const end = rows.length-1;
  let start = 0, index = end, timer, x, guide, scales, series, bars;
  const panel = document.querySelector('.plate');
  const pct = (i,k) => (rows[i][k]/rows[start][k]-1)*100;
  const part = (name,value,color) => '<div class="part"><span>'+(color?'<i style="background:'+color+'"></i>':'')+name+'</span><b>'+value+'</b></div>';
  function show(i) {
    index = Math.max(start,Math.min(i,end));
    const [month,value,second,...rest] = rows[index];
    rail.value = index; rail.setAttribute('aria-valuetext',fmt(month));
    $('asof').textContent = fmt(month);
    if (unit) {
      const prior = annual.get((Number(month.slice(0,4))-1)+month.slice(4));
      $('reading').innerHTML = value.toFixed(2)+'<small>Trillion '+unit+'</small>';
      $('figures').innerHTML = part('Year over year',prior ? signed((value/prior-1)*100) : '—',mint)
        + part('Share of total',second.toFixed(2)+'%')
        + (rest.length ? part('In USD',trillions(rest[0])) : '');
    } else if (gold) {
      $('reading').innerHTML = (value<0?'−':value>0?'+':'')+'$'+Math.abs(value)+'B<small>Net '+(value<0?'outflow':value>0?'inflow':'flow')+'</small>';
      const window = rows.slice(start,index+1), sum=d3.sum(window,d=>d[1]);
      $('figures').innerHTML = part('Since '+fmt(rows[start][0]),(sum<0?'−':'')+'$'+Math.abs(sum).toFixed(1)+'B')+
        part('Inflow months',window.filter(d=>d[1]>0).length,mint)+part('Outflow months',window.filter(d=>d[1]<0).length,red);
      bars.attr('opacity',j=>j===index?1:.68);
    } else if (compare) {
      $('reading').innerHTML = '$'+Math.round(second).toLocaleString('en-US')+'<small>Bitcoin · '+trillions(value)+' M2</small>';
      $('figures').innerHTML=part('M2',signed(pct(index,1)),mint)+part('Bitcoin',signed(pct(index,2)),amber)+'<small>Since '+fmt(rows[start][0])+'</small>';
    } else {
      $('reading').innerHTML = trillions(value)+'<small>Four economies · USD</small>';
      const parts=[second,...rest];
      $('figures').innerHTML='<div class="strip">'+parts.map((v,j)=>'<span style="background:'+colors[j]+';flex:'+v+'"></span>').join('')+'</div>'+
        ['United States','Euro area','China','Japan'].map((s,j)=>part(s,trillions(parts[j]),colors[j])).join('');
    }
    guide.attr('transform','translate('+x(index)+',0)');
    guide.selectAll('circle').attr('cy',(_,j)=>scales(series[j](index)));
  }
  function stop(){clearInterval(timer);timer=null;$('play').textContent='▶';$('play').setAttribute('aria-label','Play timeline')}
  function draw(animate=false){
    const w=$('plot').clientWidth, b=$('plot').clientHeight-28, left=56, right=w-14;
    if(w<100)return;
    svg.selectAll('*').remove();
    const ids=d3.range(start,end+1), pad=gold?(right-left)/ids.length/2:0;
    x=d3.scaleLinear().domain([start,end]).range([left+pad,right-pad]);
    series = compare ? [i=>pct(i,1),i=>pct(i,2)] : [i=>rows[i][1]];
    let [lo,hi]=d3.extent(series.flatMap(read=>ids.map(read)));
    if(gold){lo=Math.min(0,lo);hi=Math.max(0,hi)}
    const gap=(hi-lo||1)*.08;
    scales=d3.scaleLinear().domain([lo-gap,hi+gap]).range([b,16]).nice(5);
    const line=(x1,y1,x2,y2,c)=>svg.append('line').attr('x1',x1).attr('x2',x2).attr('y1',y1).attr('y2',y2).attr('stroke',c);
    for(const y of scales.ticks(5)){
      line(left,scales(y),right,scales(y),y===0?'#9eb7a6':'#ffffff23');
      svg.append('text').attr('x',left-9).attr('y',scales(y)+4).attr('text-anchor','end').text(y+(compare?'%':''));
    }
    const steps=Math.min(ids.length-1,Math.max(1,Math.floor((right-left)/95)));
    for(let k=0;k<=steps;k++){
      const i=start+Math.round(k*(end-start)/steps);
      svg.append('text').attr('x',x(i)).attr('y',b+21).attr('text-anchor',k===0?'start':k===steps?'end':'middle').text(fmt(rows[i][0]));
    }
    const motion=animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(gold){
      const width=Math.min(60,pad*1.35);
      bars=svg.selectAll('rect').data(ids).join('rect').attr('x',i=>x(i)-width/2).attr('rx',3).attr('width',width)
        .attr('fill',i=>rows[i][1]>=0?mint:red).attr('y',scales(0)).attr('height',0);
      (motion?bars.transition().duration(580):bars).attr('y',i=>Math.min(scales(0),scales(rows[i][1]))).attr('height',i=>Math.abs(scales(0)-scales(rows[i][1])));
    }else{
      if(!compare){
        const grad=svg.append('defs').append('linearGradient').attr('id','tint').attr('x1',0).attr('x2',0).attr('y1',0).attr('y2',1);
        [0,1].forEach(v=>grad.append('stop').attr('offset',v).attr('stop-color',mint).attr('stop-opacity',v?0:.25));
        svg.append('path').attr('fill','url(#tint)').attr('d',d3.area().x(x).y0(b).y1(i=>scales(rows[i][1]))(ids));
      }
      series.forEach((read,j)=>{
        const path=svg.append('path').attr('fill','none').attr('stroke',j?amber:mint).attr('stroke-linejoin','round')
          .attr('stroke-width',2.5).attr('d',d3.line().x(x).y(i=>scales(read(i)))(ids));
        if(motion){const len=path.node().getTotalLength();path.attr('stroke-dasharray',len+' '+len).attr('stroke-dashoffset',len).transition().duration(850).attr('stroke-dashoffset',0)}
      });
    }
    guide=svg.append('g');
    guide.append('line').attr('y1',12).attr('y2',b).attr('stroke','#e5f6e795').attr('stroke-dasharray','3,4');
    if(!gold)series.forEach((_,j)=>guide.append('circle').attr('r',5).attr('stroke','#0c3028').attr('stroke-width',2).attr('fill',j?amber:mint));
    show(index);
  }
  function period(n){
    stop();start=n?end-n:0;rail.min=start;rail.max=end;index=end;
    for(const b of $('range').children)b.setAttribute('aria-pressed',String(+b.value===n));
    draw(true);
  }
  for(const [n,label] of [[6,'6M'],[12,'1Y'],[36,'3Y'],[0,'All']]){
    if(n>=end)continue;
    const btn=document.createElement('button');btn.textContent=label;btn.value=n;btn.onclick=()=>period(n);$('range').append(btn);
  }
  function scrub(e){if(!x)return;stop();show(Math.round(x.invert(e.clientX-$('plot').getBoundingClientRect().left)))}
  $('plot').onpointermove=e=>{if(e.pointerType==='mouse'||e.buttons)scrub(e)};
  $('plot').onpointerdown=scrub;
  rail.oninput=()=>{stop();show(+rail.value)};
  $('latest').onclick=()=>{stop();show(end)};
  $('play').onclick=()=>{
    if(timer)return stop();
    if(index===end)show(start);
    $('play').textContent='Ⅱ';$('play').setAttribute('aria-label','Pause timeline');
    timer=setInterval(()=>{show(index+1);if(index===end)stop()},450);
  };
  document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
  panel.hidden=false;period(compare&&end>12?12:0);
  let width=$('plot').clientWidth;
  new ResizeObserver(()=>{if(width!==$('plot').clientWidth){width=$('plot').clientWidth;draw()}}).observe($('plot'));
})();
