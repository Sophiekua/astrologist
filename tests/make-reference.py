# Regenerate with: pip install pyswisseph lunarcalendar && python tests/make-reference.py
# Builds tests/reference-charts.json from the Swiss Ephemeris (Moshier mode) and lunarcalendar,
# independent of the app's own maths (Astronomy Engine).
import json, swisseph as swe
from lunarcalendar import Converter, Lunar
CASES=[ # name, date, time, utc offset h, lat, lon
 ("Ulm 1879 (Einstein)","1879-03-14","11:30",0.6661,48.3984,9.9916),
 ("London 1948","1948-11-14","21:14",0,51.5074,-0.1278),
 ("New York 1963","1963-07-02","06:45",-4,40.7128,-74.0060),
 ("Sydney 1975","1975-01-23","03:10",11,-33.8688,151.2093),
 ("Mumbai 1982","1982-09-09","17:20",5.5,19.0760,72.8777),
 ("Singapore 1990","1990-02-04","09:05",8,1.3521,103.8198),
 ("Sao Paulo 1999","1999-12-31","23:59",-2,-23.5505,-46.6333),
 ("Tokyo 2004","2004-02-29","12:00",9,35.6762,139.6503),
 ("Reykjavik 2012","2012-06-21","00:30",0,64.1466,-21.9426),
 ("Cape Town 2020","2020-01-24","15:45",2,-33.9249,18.4241),
 ("Leap-day Chinese edge 1966","1966-01-21","10:00",8,22.3193,114.1694),
 ("Lunar New Year day 2023","2023-01-22","08:00",8,22.3193,114.1694),
]
B=[("Sun",swe.SUN),("Moon",swe.MOON),("Mercury",swe.MERCURY),("Venus",swe.VENUS),("Mars",swe.MARS),("Jupiter",swe.JUPITER),("Saturn",swe.SATURN),("Uranus",swe.URANUS),("Neptune",swe.NEPTUNE),("Pluto",swe.PLUTO),("North Node",swe.MEAN_NODE)]
ANIM=['Rat','Ox','Tiger','Rabbit','Dragon','Snake','Horse','Goat','Monkey','Rooster','Dog','Pig']
def red(n,master=True):
    while n>9 and not (master and n in (11,22,33)): n=sum(int(c) for c in str(n))
    return n
swe.set_sid_mode(swe.SIDM_LAHIRI)
out=[]
for name,date,time,tz,lat,lon in CASES:
    Y,M,D=map(int,date.split('-')); h,mi=map(int,time.split(':'))
    ut=h+mi/60-tz
    jd=swe.julday(Y,M,D,ut)  # ut may be <0 or >24; julday handles fractional hours
    flg=swe.FLG_MOSEPH|swe.FLG_SPEED
    P={}
    for k,b in B:
        r,_=swe.calc_ut(jd,b,flg); P[k]={"lon":round(r[0],5),"retro":r[3]<0}
    cusps,ascmc=swe.houses_ex(jd,lat,lon,b'P',swe.FLG_MOSEPH)
    ay=swe.get_ayanamsa_ut(jd)
    rec={"name":name,"input":{"date":date,"time":time,"tz":tz,"lat":lat,"lon":lon},
         "P":P,"asc":round(ascmc[0],5),"mc":round(ascmc[1],5),"cusps":[round(c,5) for c in cusps[:12]],
         "ayanamsa":round(ay,5),
         "lifePath":red(red(M)+red(D)+red(sum(int(c) for c in str(Y))))}
    if 1901<=Y<=2099:
        lny=Converter.Lunar2Solar(Lunar(Y,1,1,isleap=False))
        cy=Y if (M,D)>=(lny.month,lny.day) else Y-1
        rec["chineseAnimal"]=ANIM[(cy-4)%12]; rec["lunarNewYear"]=f"{lny.year}-{lny.month:02d}-{lny.day:02d}"
    out.append(rec)
json.dump({"source":"Swiss Ephemeris %s (Moshier), Placidus houses, Lahiri ayanamsa; Chinese New Year from the lunarcalendar package; Life Path by Pythagorean digit sums"%swe.version,"charts":out},open(__import__('os').path.join(__import__('os').path.dirname(__file__),'reference-charts.json'),'w'),indent=1)
print(len(out))
