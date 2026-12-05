# Regenerate with: pip install lunar_python && python tests/make-bazi-reference.py
# Reference BaZi charts from lunar_python (6tail), an established open-source Chinese calendar library.
# Times are Beijing time (UTC+8), the time zone lunar_python uses for solar terms.
import json, os, random
from lunar_python import Solar
from lunar_python.util import LunarUtil as U
random.seed(2026)
cases=[]
for i in range(60):
    y=random.randint(1920,2035); mo=random.randint(1,12); d=random.randint(1,28); h=random.randint(0,23); mi=random.randint(0,59)
    if i%6==0: mo,d=2,random.randint(2,6)        # around Li Chun
    if i%6==1: d=random.choice([4,5,6,7,8])      # around other solar terms
    if i%5==0: h=23                               # late Rat hour
    g=i%2; zi='23' if i%3==0 else 'midnight'
    ec=Solar.fromYmdHms(y,mo,d,h,mi,0).getLunar().getEightChar(); ec.setSect(1 if zi=='23' else 2)
    yun=ec.getYun(1 if g else 0,1)
    cases.append(dict(date=f"{y}-{mo:02d}-{d:02d}",time=f"{h:02d}:{mi:02d}",tz=8,lat=39.9042,lon=116.4074,
        gender='male' if g else 'female',zi=zi,pillars=[ec.getYear(),ec.getMonth(),ec.getDay(),ec.getTime()],
        luck=[x.getGanZhi() for x in yun.getDaYun()[1:10]],startAge=round(yun.getStartYear()+yun.getStartMonth()/12+yun.getStartDay()/365,3)))
G='甲乙丙丁戊己庚辛壬癸'
ref=dict(source='lunar_python (6tail) EightChar and Yun; sect 2 = new day at midnight, sect 1 = new day at 23:00',
         charts=cases,hiddenStems={z:U.ZHI_HIDE_GAN[z] for z in '子丑寅卯辰巳午未申酉戌亥'},
         tenGods={a+b:U.SHI_SHEN[a+b] for a in G for b in G})
json.dump(ref,open(os.path.join(os.path.dirname(__file__),'reference-bazi.json'),'w'),ensure_ascii=False,indent=1)
print(len(cases))
