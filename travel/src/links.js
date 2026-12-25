import { dmy } from './dates.js';

// `opens` tells the user what to expect: 'search' lands on this route and date,
// 'route' on the route without the date, 'home' on a blank search form.
const link = (app, url, opens, note) => ({ app, url, opens, ...(note && { note }) });
const enc = encodeURIComponent;
const slug = (city) => ({ Bengaluru: 'bangalore', Mysuru: 'mysore', Mangaluru: 'mangalore' }[city] ?? city)
  .toLowerCase().replace(/[^a-z0-9]+/g, '-');

export const trainLinks = (from, to, date) => [
  link('IRCTC', 'https://www.irctc.co.in/nget/train-search', 'home', 'Official site'),
  link('ConfirmTkt', `https://www.confirmtkt.com/rbooking/trains/from/${enc(from)}/to/${enc(to)}/${dmy(date)}`, 'search'),
  link('ixigo', `https://www.ixigo.com/search/result/train/${enc(from)}/${enc(to)}/${dmy(date, '')}//1/0/0/0/ALL`, 'search'),
];

export const flightLinks = (from, to, date, pax) => {
  const [y, m, d] = date.split('-');
  return [
    link('Google Flights', `https://www.google.com/travel/flights?q=${enc(`one way flights from ${from} to ${to} on ${date} for ${pax} adults`)}&curr=INR&gl=in&hl=en`, 'search'),
    link('MakeMyTrip', `https://www.makemytrip.com/flight/search?itinerary=${from}-${to}-${enc(`${d}/${m}/${y}`)}&tripType=O&paxType=A-${pax}_C-0_I-0&intl=false&cabinClass=E`, 'search'),
    link('ixigo', `https://www.ixigo.com/search/result/flight?from=${from}&to=${to}&date=${d}${m}${y}&adults=${pax}&children=0&infants=0&class=e`, 'search'),
    link('Cleartrip', `https://www.cleartrip.com/flights/results?adults=${pax}&childs=0&infants=0&class=Economy&depart_date=${enc(`${d}/${m}/${y}`)}&from=${from}&to=${to}`, 'search'),
    link('Skyscanner', `https://www.skyscanner.co.in/transport/flights/${from.toLowerCase()}/${to.toLowerCase()}/${y.slice(2)}${m}${d}/?adultsv2=${pax}`, 'search'),
  ];
};

export const busLinks = (from, to) => [
  link('redBus', `https://www.redbus.in/bus-tickets/${slug(from)}-to-${slug(to)}`, 'route'),
  link('AbhiBus', 'https://www.abhibus.com/', 'home'),
  link('Paytm', 'https://tickets.paytm.com/bus/', 'home'),
];
