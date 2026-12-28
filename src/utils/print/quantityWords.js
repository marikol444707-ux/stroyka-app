// Exact decimal text for a draft quantity, without rounding or converting units.
const ones = ['','один','два','три','четыре','пять','шесть','семь','восемь','девять'];
const teens = ['десять','одиннадцать','двенадцать','тринадцать','четырнадцать','пятнадцать','шестнадцать','семнадцать','восемнадцать','девятнадцать'];
const tens = ['','','двадцать','тридцать','сорок','пятьдесят','шестьдесят','семьдесят','восемьдесят','девяносто'];
const hundreds = ['','сто','двести','триста','четыреста','пятьсот','шестьсот','семьсот','восемьсот','девятьсот'];
const scales = [
  ['', '', ''], ['тысяча','тысячи','тысяч'], ['миллион','миллиона','миллионов'], ['миллиард','миллиарда','миллиардов'],
];
const form = n => n%100>=11 && n%100<=14 ? 2 : n%10===1 ? 0 : n%10>=2 && n%10<=4 ? 1 : 2;
const group = (n,female) => {
  const rest=n%100,one=n%10;
  return [hundreds[Math.floor(n/100)], ...(rest>=10 && rest<20 ? [teens[rest-10]]
    : [tens[Math.floor(rest/10)], female && one===1?'одна':female && one===2?'две':ones[one]])].filter(Boolean).join(' ');
};
const words = (n,female=false) => {
  if(!n) return 'ноль';
  const parts=[];
  for(let i=0;n>0;i++,n=Math.floor(n/1000)){
    const value=n%1000;
    if(value) parts.unshift([group(value,i===1 || (i===0&&female)),scales[i][form(value)]].filter(Boolean).join(' '));
  }
  return parts.join(' ');
};
const denominator = [
  ['десятая','десятых'],['сотая','сотых'],['тысячная','тысячных'],
  ['десятитысячная','десятитысячных'],['стотысячная','стотысячных'],['миллионная','миллионных'],
];
export function quantityWords(quantity) {
  const raw=String(quantity??'').trim().replace(',','.');
  if(!/^\d+(?:\.\d+)?$/.test(raw)) return '';
  const [whole,decimal='']=raw.split('.');
  const fraction=decimal.replace(/0+$/,'');
  const number=Number(whole);
  if(!Number.isSafeInteger(number)||number>=1e12||fraction.length>6||(!number&&!fraction)) return '';
  if(!fraction) return words(number);
  const part=Number(fraction);
  return words(number,true)+' '+(form(number)===0?'целая':'целых')+' '+words(part,true)+' '+
    denominator[fraction.length-1][form(part)===0?0:1];
}
