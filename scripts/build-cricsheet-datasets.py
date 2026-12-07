"""Generate verified public/classic-players.js (180 IPL legends/top players) and public/season-stats.js (2024-2026 & career) from Cricsheet."""
import csv
import json
import math
import re
import sys
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

SCRATCH = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(
    '/Users/new/.gemini/antigravity/brain/e420c48e-4925-476d-a23a-4b5fc52e72a9/scratch/cricsheet'
)
ZIP_PATH = SCRATCH / 'ipl_json.zip'
PEOPLE_CSV = SCRATCH / 'people.csv'
NAMES_CSV = SCRATCH / 'names.csv'

DISMISSALS = {'bowled', 'caught', 'caught and bowled', 'lbw', 'stumped', 'hit wicket'}
RECENT_SEASONS = ['2024', '2025', '2026']

TEAM_ABBR = {
    'Chennai Super Kings': 'CSK',
    'Mumbai Indians': 'MI',
    'Royal Challengers Bangalore': 'RCB',
    'Royal Challengers Bengaluru': 'RCB',
    'Kolkata Knight Riders': 'KKR',
    'Sunrisers Hyderabad': 'SRH',
    'Delhi Capitals': 'DC',
    'Delhi Daredevils': 'DC',
    'Punjab Kings': 'PBKS',
    'Kings XI Punjab': 'PBKS',
    'Rajasthan Royals': 'RR',
    'Gujarat Titans': 'GT',
    'Lucknow Super Giants': 'LSG',
    'Deccan Chargers': 'DEC',
    'Pune Warriors': 'PWI',
    'Rising Pune Supergiant': 'RPS',
    'Rising Pune Supergiants': 'RPS',
    'Gujarat Lions': 'GL',
    'Kochi Tuskers Kerala': 'KTK',
}


def norm_key(name):
    return re.sub(r'[^a-z0-9]', '', unicodedata.normalize('NFKD', name).lower())


def empty_season():
    return [0] * 19


def merge_season(target, src):
    for idx in (0, 1, 2, 3, 4, 7, 8, 9, 10, 11, 12, 13, 14, 17, 18):
        target[idx] += src[idx]
    if src[5] > target[5] or (src[5] == target[5] and src[6] > target[6]):
        target[5], target[6] = src[5], src[6]
    if src[15] > target[15] or (src[15] == target[15] and (target[15] == 0 or src[16] < target[16])):
        target[15], target[16] = src[15], src[16]


per_season = defaultdict(lambda: defaultdict(empty_season))
career = defaultdict(empty_season)
career_seasons = defaultdict(set)
latest_team = {}
team_counts = defaultdict(lambda: defaultdict(int))

with zipfile.ZipFile(ZIP_PATH) as archive:
    for filename in sorted(n for n in archive.namelist() if n.endswith('.json')):
        match = json.loads(archive.read(filename))
        info = match['info']
        season_raw = str(info.get('season', info['dates'][0][:4]))
        season_year = season_raw[:4] if '/' not in season_raw else (
            '2008' if season_raw == '2007/08' else '2010' if season_raw == '2009/10' else '2020'
        )
        date = info['dates'][0]
        people = info['registry']['people']

        match_players = {}
        for team_name, squad in info['players'].items():
            abbr = TEAM_ABBR.get(team_name, team_name[:4].upper())
            for p_name in squad:
                pid = people.get(p_name)
                if not pid:
                    continue
                match_players[pid] = abbr
                team_counts[pid][abbr] += 1
                prev = latest_team.get(pid)
                if not prev or date >= prev[0]:
                    latest_team[pid] = (date, abbr)

        bat_match = defaultdict(lambda: [0, 0, 0, 0, 0, 0])
        bowl_match = defaultdict(lambda: [0, 0, 0, 0])
        played_match = False

        for innings in match.get('innings', []):
            if innings.get('super_over'):
                continue
            for over in innings.get('overs', []):
                for ball in over.get('deliveries', []):
                    played_match = True
                    batter_pid = people.get(ball['batter'])
                    bowler_pid = people.get(ball['bowler'])
                    extras = ball.get('extras', {})
                    if batter_pid:
                        bm = bat_match[batter_pid]
                        bm[0] = 1
                        r_bat = ball['runs']['batter']
                        bm[1] += r_bat
                        if 'wides' not in extras:
                            bm[2] += 1
                        if r_bat == 4 and not ball['runs'].get('non_boundary'):
                            bm[4] += 1
                        elif r_bat == 6 and not ball['runs'].get('non_boundary'):
                            bm[5] += 1
                    if bowler_pid:
                        bw = bowl_match[bowler_pid]
                        bw[0] = 1
                        if 'wides' not in extras and 'noballs' not in extras:
                            bw[1] += 1
                        bw[2] += ball['runs']['total'] - sum(
                            extras.get(k, 0) for k in ('byes', 'legbyes', 'penalty')
                        )
                    for w in ball.get('wickets', []):
                        kind = w.get('kind', '')
                        if bowler_pid and kind in DISMISSALS:
                            bowl_match[bowler_pid][3] += 1
                        out_pid = people.get(w.get('player_out', ''))
                        if out_pid and kind != 'retired hurt':
                            bat_match[out_pid][0] = 1
                            bat_match[out_pid][3] = 1

        if not played_match:
            continue

        for pid in match_players:
            career_seasons[pid].add(season_year)
            bm = bat_match.get(pid)
            bw = bowl_match.get(pid)
            m_tuple = [
                1,
                bm[0] if bm and bm[0] else 0,
                bm[1] if bm else 0,
                bm[2] if bm else 0,
                bm[3] if bm else 0,
                bm[1] if bm and bm[0] else 0,
                1 if (bm and bm[0] and bm[3] == 0) else 0,
                1 if (bm and 50 <= bm[1] < 100) else 0,
                1 if (bm and bm[1] >= 100) else 0,
                bm[4] if bm else 0,
                bm[5] if bm else 0,
                1 if (bw and bw[0]) else 0,
                bw[1] if bw else 0,
                bw[2] if bw else 0,
                bw[3] if bw else 0,
                bw[3] if (bw and bw[0]) else 0,
                bw[2] if (bw and bw[0]) else 0,
                1 if (bw and bw[3] == 4) else 0,
                1 if (bw and bw[3] >= 5) else 0,
            ]
            merge_season(career[pid], m_tuple)
            if season_year in RECENT_SEASONS:
                merge_season(per_season[pid][season_year], m_tuple)


reg_names = defaultdict(set)
with open(PEOPLE_CSV, encoding='utf-8') as f:
    for row in csv.DictReader(f):
        pid = row['identifier']
        if pid not in career:
            continue
        for col in ('name', 'unique_name'):
            if row.get(col):
                reg_names[norm_key(row[col])].add(pid)

with open(NAMES_CSV, encoding='utf-8') as f:
    for row in csv.DictReader(f):
        pid = row['identifier']
        if pid in career and row.get('name'):
            reg_names[norm_key(row['name'])].add(pid)

ALIASES = {
    'mohdarshadkhan': 'Arshad Khan', 'arshadkhan': 'Arshad Khan',
    'varunchakaravarthy': 'Varun Chakravarthy', 'smaranravichandran': 'Smaran Ravichandaran',
    'yudhvirsingh': 'Yudhvir Singh Charak', 'lungisaningidi': 'Lungi Ngidi',
    'amanraoperala': 'Aman Rao', 'vaibhavsooryavanshi': 'Vaibhav Suryavanshi',
    'mohammedshami': 'Mohammad Shami', 'mohammedsiraj': 'Mohammed Siraj',
    'mohammadwaqarsalamkheil': 'Waqar Salamkheil', 'deepakhooda': 'DJ Hooda',
    'sarfarazkhan': 'SN Khan', 'matheeshapathirana': 'M Pathirana',
    'rahulchahar': 'RD Chahar', 'maheeshtheekshana': 'M Theekshana',
    'mayankagarawal': 'MA Agarwal', 'mayankagarwal': 'MA Agarwal',
    'rahultripathi': 'RA Tripathi', 'jacobduffy': 'JA Duffy',
    'matthenry': 'MJ Henry', 'spencerjohnson': 'SH Johnson',
    'klrahul': 'KL Rahul', 'msdhoni': 'MS Dhoni', 'abdevilliers': 'AB de Villiers',
    'viratkohli': 'V Kohli', 'rohitsharma': 'RG Sharma', 'sureshraina': 'SK Raina',
    'chrisgayle': 'CH Gayle', 'lasithmalinga': 'SL Malinga', 'shanewatson': 'SR Watson',
    'davidwarner': 'DA Warner', 'andrerussell': 'AD Russell', 'sunilnarine': 'SP Narine',
    'jaspritbumrah': 'JJ Bumrah', 'rashidkhan': 'Rashid Khan',
    'yuzvendrachahal': 'YS Chahal', 'ravindrajadeja': 'RA Jadeja',
    'kieronpollard': 'KA Pollard', 'shikhardhawan': 'S Dhawan',
    'gautamgambhir': 'G Gambhir', 'yusufpathan': 'YK Pathan',
    'ravichandranashwin': 'R Ashwin', 'dwaynebravo': 'DJ Bravo',
    'harbhajansingh': 'Harbhajan Singh', 'amitmishra': 'A Mishra',
    'bhuvneshwarkumar': 'B Kumar', 'dalesteyn': 'DW Steyn',
    'sachintendulkar': 'SR Tendulkar', 'virendersehwag': 'V Sehwag',
    'yuvrajsingh': 'Yuvraj Singh', 'zaheerkhan': 'Z Khan',
    'piyushchawla': 'PP Chawla', 'imrantahir': 'Imran Tahir',
    'ashishnehra': 'A Nehra', 'brendonmccullum': 'BB McCullum',
    'adamgilchrist': 'AC Gilchrist', 'kumarsangakkara': 'KC Sangakkara',
    'jacqueskallis': 'JH Kallis', 'michaelhussey': 'MEK Hussey',
    'matthewhayden': 'ML Hayden', 'shaunmarsh': 'SE Marsh',
    'fafduplessis': 'F du Plessis', 'glennmaxwell': 'GJ Maxwell',
    'josbuttler': 'JC Buttler', 'sanjusamson': 'SV Samson',
    'rishabhpant': 'RR Pant', 'suryakumaryadav': 'SA Yadav',
    'hardikpandya': 'HH Pandya', 'shubmangill': 'Shubman Gill',
    'kagisorabada': 'K Rabada', 'trentboult': 'TA Boult',
    'mitchellstarc': 'MA Starc', 'patcummins': 'PJ Cummins',
    'axarpatel': 'AR Patel', 'kuldeepyadav': 'Kuldeep Yadav',
    'shreyasiyer': 'SS Iyer', 'ruturajgaikwad': 'RD Gaikwad',
    'yashasvijaiswal': 'YBK Jaiswal', 'abhisheksharma': 'Abhishek Sharma',
    'nicholaspooran': 'N Pooran', 'heinrichklaasen': 'H Klaasen',
    'quintondecock': 'Q de Kock', 'dineshkarthik': 'KD Karthik',
    'robinuthappa': 'RV Uthappa', 'ambatirayudu': 'AT Rayudu',
    'ajinkyarahane': 'AM Rahane', 'manishpandey': 'MK Pandey',
    'vijayshankar': 'V Shankar', 'nitishrana': 'N Rana',
    'prithvishaw': 'PP Shaw', 'ishankishan': 'Ishan Kishan',
    'tilakvarma': 'Tilak Varma', 'rinkusingh': 'RK Singh',
    'arshdeepsingh': 'Arshdeep Singh', 'mohammadshami': 'Mohammad Shami',
    'umeshyadav': 'UT Yadav', 'ishantsharma': 'I Sharma',
    'sandeepsharma': 'Sandeep Sharma', 'harshalpatel': 'HV Patel',
    'deepakchahar': 'DL Chahar', 'shardulthakur': 'SN Thakur',
    'krunalpandya': 'KH Pandya', 'washingtonsundar': 'Washington Sundar',
    'rahultewatia': 'R Tewatia', 'riyanparag': 'R Parag',
    'shivamdube': 'S Dube', 'venkateshiyer': 'VR Iyer',
    'varunchakravarthy': 'CV Varun', 'ravibishnoi': 'Ravi Bishnoi',
    'tnatarajan': 'T Natarajan', 'aveshkhan': 'Avesh Khan',
    'khaleelahmed': 'KK Ahmed', 'mukeshkumar': 'Mukesh Kumar',
    'prasidhkrishna': 'M Prasidh Krishna', 'jofraarcher': 'JC Archer',
    'joshhazlewood': 'JR Hazlewood', 'anrichnortje': 'A Nortje',
    'lockieferguson': 'LH Ferguson', 'marcusstoinis': 'MP Stoinis',
    'samcurran': 'SM Curran', 'camerongreen': 'C Green',
    'liamlivingstone': 'LS Livingstone', 'moeenali': 'MM Ali',
    'benstokes': 'BA Stokes', 'jasonholder': 'JO Holder',
    'waninduhasaranga': 'PWH de Silva', 'mitchellsantner': 'MJ Santner',
    'aidenmarkram': 'AK Markram', 'davidmiller': 'DA Miller',
    'shimronhetmyer': 'SO Hetmyer', 'jonnybairstow': 'JM Bairstow',
    'jasonroy': 'JJ Roy', 'travishead': 'TM Head',
    'mitchellmarsh': 'MR Marsh', 'stevesmith': 'SPD Smith',
    'kanewilliamson': 'KS Williamson', 'eoinmorgan': 'EJG Morgan',
    'aaronfinch': 'AJ Finch', 'shanewarne': 'SK Warne',
    'muttiahmuralitharan': 'M Muralitharan', 'anilkumble': 'A Kumble',
    'rpsingh': 'RP Singh', 'irfanpathan': 'IK Pathan',
    'praveenkumar': 'P Kumar', 'munafpatel': 'MM Patel',
    'sreesanth': 'S Sreesanth', 'vinaykumar': 'R Vinay Kumar',
    'mornemorkel': 'M Morkel', 'albiemorkel': 'JA Morkel',
    'dwaynesmith': 'DR Smith', 'lendlsimmons': 'LMP Simmons',
    'muralivijay': 'M Vijay', 'wriddhimansaha': 'WP Saha',
    'parthivpatel': 'PA Patel', 'namanojha': 'NV Ojha',
    'karunnair': 'KK Nair', 'shreyasgopal': 'S Gopal',
    'karnsharma': 'KV Sharma', 'jaydevunadkat': 'JD Unadkat',
    'dhawalkulkarni': 'DS Kulkarni', 'mohitsharma': 'MM Sharma',
    'siddarthkaul': 'S Kaul', 'mustafizurrahman': 'Mustafizur Rahman',
    'chrismorris': 'CH Morris', 'mitchelljohnson': 'MG Johnson',
    'timsouthee': 'TG Southee', 'adamzampa': 'A Zampa',
    'shakibalhasan': 'Shakib Al Hasan', 'jpduminy': 'JP Duminy',
    'rosstaylor': 'LRPL Taylor', 'kevinpietersen': 'KP Pietersen',
    'rahuldravid': 'R Dravid', 'souravganguly': 'SC Ganguly',
    'mahelajayawardene': 'DPMD Jayawardene', 'tillakaratnedilshan': 'TM Dilshan',
    'sanathjayasuriya': 'ST Jayasuriya', 'bradhodge': 'BJ Hodge',
    'cameronwhite': 'CL White', 'davidhussey': 'DJ Hussey',
    'andrewsymonds': 'A Symonds', 'brettlee': 'B Lee',
    'mitchellmcclenaghan': 'MJ McClenaghan', 'nathancoulternile': 'NM Coulter-Nile',
    'jamesfaulkner': 'JP Faulkner', 'saisudharsan': 'B Sai Sudharsan',
    'devduttpadikkal': 'D Padikkal', 'rajatpatidar': 'RM Patidar',
    'jiteshsharma': 'JM Sharma', 'dhruvjurel': 'DC Jurel',
    'prabhsimransingh': 'Prabhsimran Singh', 'philsalt': 'PD Salt',
    'timdavid': 'TH David', 'marcojansen': 'M Jansen',
    'noorahmad': 'Noor Ahmad', 'naveenulhaq': 'Naveen-ul-Haq',
    'fazalhaqfarooqi': 'Fazalhaq Farooqi', 'mohsinkhan': 'Mohsin Khan',
    'yashdayal': 'Yash Dayal', 'vaibhavarora': 'VG Arora',
    'harshitrana': 'Harshit Rana', 'mayankyadav': 'Mayank Yadav',
    'nitishkumarreddy': 'Nithish Kumar Reddy', 'shashanksingh': 'Shashank Singh',
    'ashutoshsharma': 'Ashutosh Sharma', 'ramandeepsingh': 'Ramandeep Singh',
    'willjacks': 'WG Jacks', 'jakefrasermcgurk': 'J Fraser-McGurk',
    'romarioshepherd': 'R Shepherd', 'tushardeshpande': 'TU Deshpande',
    'rsaikishore': 'R Sai Kishore', 'suyashsharma': 'Suyash Sharma',
    'digveshrathi': 'Digvesh Singh', 'vyshakvijaykumar': 'Vijaykumar Vyshak',
    'akashdeep': 'Akash Deep', 'geraldcoetzee': 'G Coetzee',
    'darylmitchell': 'DJ Mitchell', 'rachinravindra': 'R Ravindra',
    'kylemayers': 'KR Mayers', 'rovmanpowell': 'R Powell',
    'shaihope': 'SD Hope', 'kusalmendis': 'BKG Mendis',
    'pathumnissanka': 'P Nissanka', 'mujeeburrahman': 'Mujeeb Ur Rahman',
    'lakshmipathybalaji': 'L Balaji', 'rajatbhatia': 'R Bhatia',
    'subramaniambadrinath': 'S Badrinath', 'saurabhtiwary': 'SS Tiwary',
    'manojtiwary': 'MK Tiwary', 'stuartbinny': 'STR Binny',
    'kedarjadhav': 'KM Jadhav', 'shahbaznadeem': 'S Nadeem',
    'shahbazahmed': 'Shahbaz Ahmed', 'krishnappagowtham': 'K Gowtham',
    'chrislynn': 'CA Lynn', 'evinlewis': 'E Lewis',
    'coreyanderson': 'CJ Anderson', 'devonconway': 'DP Conway',
    'tristanstubbs': 'T Stubbs', 'ryanrickelton': 'RD Rickelton',
    'dewaldbrevis': 'D Brevis', 'angkrishraghuvanshi': 'A Raghuvanshi',
    'abishekporel': 'Abishek Porel', 'abhishekporel': 'Abishek Porel',
    'vaibhavsuryavanshi': 'Vaibhav Suryavanshi', 'ayushbadoni': 'A Badoni',
    'abdulsamad': 'Abdul Samad', 'shahrukhkhan': 'M Shahrukh Khan',
    'nehalwadhera': 'N Wadhera', 'namanDhir': 'Naman Dhir', 'namandhir': 'Naman Dhir',
    'ankitrajput': 'AS Rajpoot', 'prashantchopra': 'P Chopra',
    'manvinderbisla': 'MS Bisla', 'paulvalthaty': 'PC Valthaty',
    'swapnilasnodkar': 'SA Asnodkar', 'pradeepSangwan': 'PJ Sangwan', 'pradeepsangwan': 'PJ Sangwan',
    'sudeepTyagi': 'S Tyagi', 'sudeeptyagi': 'S Tyagi',
    'dougbollinger': 'DE Bollinger', 'dirkNannes': 'DP Nannes', 'dirknannes': 'DP Nannes',
    'shauntait': 'SW Tait', 'ryanharris': 'RJ Harris', 'benhilfenhaus': 'BW Hilfenhaus',
    'pragyanOjha': 'PP Ojha', 'pragyanojha': 'PP Ojha',
    'rahulsharma': 'R Sharma', 'iqbalabdulla': 'Iqbal Abdulla',
    'piyushChawla': 'PP Chawla', 'mandeepSingh': 'Mandeep Singh', 'mandeepsingh': 'Mandeep Singh',
    'deepakChahar': 'DL Chahar', 'varunAaron': 'VR Aaron', 'varunaaron': 'VR Aaron',
    'umranmalik': 'Umran Malik', 'kuldipsen': 'KR Sen', 'kuldeepsen': 'KR Sen',
    'yashThakur': 'Yash Thakur', 'yashthakur': 'Yash Thakur',
    'akaskmadhwal': 'Akash Madhwal', 'akashmadhwal': 'Akash Madhwal',
    'rasikhdar': 'Rasikh Salam', 'harpreetbrar': 'Harpreet Brar',
    'abdulSamad': 'Abdul Samad', 'anukulroy': 'AS Roy',
    'mitchelljohnson': 'MG Johnson', 'benlaughlin': 'B Laughlin',
    'benCutting': 'BCJ Cutting', 'bencutting': 'BCJ Cutting',
    'danChristian': 'DT Christian', 'danchristian': 'DT Christian',
    'moiseshenriques': 'MC Henriques', 'colindegrandhomme': 'C de Grandhomme',
    'angeloMathews': 'AD Mathews', 'angelomathews': 'AD Mathews',
    'thisaraperera': 'NLTC Perera', 'raviBopara': 'RS Bopara', 'ravibopara': 'RS Bopara',
    'hashimAmla': 'HM Amla', 'hashimamla': 'HM Amla',
    'bradHogg': 'GB Hogg', 'azharmahmood': 'Azhar Mahmood',
    'johanstha': 'J Botha', 'johanbotha': 'J Botha',
    'roelofvandermerwe': 'RE van der Merwe', 'alviro': 'AN Petersen',
    'ryantendoeschate': 'RN ten Doeschate', 'ryanTenDoeschate': 'RN ten Doeschate',
    'jesseRyder': 'JD Ryder', 'jesseryder': 'JD Ryder',
    'herschellegibbs': 'HH Gibbs', 'graemesmith': 'GC Smith',
    'kumar': 'KC Sangakkara', 'robbieuthappa': 'RV Uthappa',
    'shivammavi': 'Shivam Mavi', 'kamleshnagarkoti': 'KL Nagarkoti',
    'chetanSakariya': 'C Sakariya', 'chetansakariya': 'C Sakariya',
    'kartiktyagi': 'Kartik Tyagi', 'praveenDubey': 'P Dubey', 'praveendubey': 'P Dubey',
    'allahr': 'AM Ghazanfar', 'allahmohammadghazanfar': 'AM Ghazanfar',
    'viprajnigam': 'Vipraj Nigam', 'harshdubey': 'Harsh Dubey',
    'princeyadav': 'Prince Yadav', 'digveshsingh': 'Digvesh Singh',
    'suryanshshedge': 'Suryansh Shedge', 'priyansharya': 'Priyansh Arya',
    'kashveegautam': 'K Gautam', 'mayankmarkande': 'M Markande',
    'shreyas': 'SS Iyer', 'nitishrana': 'N Rana', 'tushar': 'TU Deshpande',
    'lukeWright': 'LJ Wright', 'lukewright': 'LJ Wright',
    'owaisShah': 'OA Shah', 'owaisshah': 'OA Shah',
    'manoj': 'MK Tiwary', 'laxmipathybalaji': 'L Balaji',
    'shoaibmalik': 'Shoaib Malik', 'sohailtanvir': 'Sohail Tanvir',
    'misbahulhaq': 'Misbah-ul-Haq', 'kamranakmal': 'Kamran Akmal',
    'brendontaylor': 'BRM Taylor', 'dineshchandimal': 'LD Chandimal',
    'noor': 'Noor Ahmad', 'joshlittle': 'JB Little',
    'rileymeredith': 'RP Meredith', 'jasonbehrendorff': 'JP Behrendorff',
    'jhyeRichardson': 'JA Richardson', 'jhyerichardson': 'JA Richardson',
    'seanabbott': 'SA Abbott', 'kylejamieson': 'KA Jamieson',
    'adamMilne': 'AF Milne', 'adammilne': 'AF Milne',
    'matthewpott': 'MJ Potts', 'reecetopley': 'RJW Topley',
    'davidwilley': 'DJ Willey', 'markwood': 'MA Wood',
    'chriswoakes': 'CR Woakes', 'tomcurran': 'TK Curran',
    'adilkhan': 'AU Rashid', 'adilrashid': 'AU Rashid',
    'matheesha': 'M Pathirana', 'dushmanthachameera': 'PVD Chameera',
    'nuwanthushara': 'N Thushara', 'eshanmalinga': 'E Malinga',
    'azmatullahomarzai': 'Azmatullah Omarzai', 'gurbaz': 'Rahmanullah Gurbaz',
    'rahmanullahgurbaz': 'Rahmanullah Gurbaz', 'gulbadinnaib': 'Gulbadin Naib',
    'noorahmad': 'Noor Ahmad', 'karimjanat': 'Karim Janat',
    'sikandarraza': 'Sikandar Raza', 'blessingmuzarabani': 'B Muzarabani',
    'samitpatel': 'SR Patel', 'liamplunkett': 'LE Plunkett',
    'shivilkaushik': 'S Kaushik', 'varunchak': 'CV Varun',
}

def resolve_pid(name):
    nk = norm_key(name)
    alias = ALIASES.get(nk)
    if alias:
        pids = reg_names.get(norm_key(alias))
        if pids:
            return max(pids, key=lambda p: career[p][0])
    pids = reg_names.get(nk)
    if pids:
        return max(pids, key=lambda p: career[p][0])
    return None


# Curated 180 unique legendary & top IPL players across all eras (2008-2026):
# 42 Batters (BAT), 18 Wicketkeepers (WK), 60 All-rounders (AR), 42 Fast bowlers (FAST), 18 Spinners (SPIN)
CLASSIC_ROSTER = [
    # --- BATTERS (42) ---
    ("Virat Kohli", "India", "Batter", 200, "BAT"),
    ("Rohit Sharma", "India", "Batter", 200, "BAT"),
    ("Suresh Raina", "India", "Batter", 200, "BAT"),
    ("David Warner", "Overseas", "Batter", 200, "BAT"),
    ("Shikhar Dhawan", "India", "Batter", 200, "BAT"),
    ("AB de Villiers", "Overseas", "Batter", 200, "BAT"),
    ("Chris Gayle", "Overseas", "Batter", 200, "BAT"),
    ("Gautam Gambhir", "India", "Batter", 200, "BAT"),
    ("Suryakumar Yadav", "India", "Batter", 200, "BAT"),
    ("Shubman Gill", "India", "Batter", 200, "BAT"),
    ("Faf du Plessis", "Overseas", "Batter", 150, "BAT"),
    ("Ajinkya Rahane", "India", "Batter", 150, "BAT"),
    ("Ambati Rayudu", "India", "Batter", 150, "BAT"),
    ("Shreyas Iyer", "India", "Batter", 200, "BAT"),
    ("Ruturaj Gaikwad", "India", "Batter", 200, "BAT"),
    ("Yashasvi Jaiswal", "India", "Batter", 200, "BAT"),
    ("David Miller", "Overseas", "Batter", 150, "BAT"),
    ("Sachin Tendulkar", "India", "Batter", 200, "BAT"),
    ("Virender Sehwag", "India", "Batter", 200, "BAT"),
    ("Michael Hussey", "Overseas", "Batter", 150, "BAT"),
    ("Shaun Marsh", "Overseas", "Batter", 150, "BAT"),
    ("Manish Pandey", "India", "Batter", 100, "BAT"),
    ("Murali Vijay", "India", "Batter", 100, "BAT"),
    ("Sai Sudharsan", "India", "Batter", 150, "BAT"),
    ("Tilak Varma", "India", "Batter", 150, "BAT"),
    ("Travis Head", "Overseas", "Batter", 200, "BAT"),
    ("Rinku Singh", "India", "Batter", 150, "BAT"),
    ("Rajat Patidar", "India", "Batter", 150, "BAT"),
    ("Rahul Dravid", "India", "Batter", 150, "BAT"),
    ("Matthew Hayden", "Overseas", "Batter", 150, "BAT"),
    ("Steve Smith", "Overseas", "Batter", 150, "BAT"),
    ("Kane Williamson", "Overseas", "Batter", 150, "BAT"),
    ("Shimron Hetmyer", "Overseas", "Batter", 100, "BAT"),
    ("Mayank Agarwal", "India", "Batter", 100, "BAT"),
    ("Devdutt Padikkal", "India", "Batter", 100, "BAT"),
    ("Prithvi Shaw", "India", "Batter", 75, "BAT"),
    ("Nitish Rana", "India", "Batter", 100, "BAT"),
    ("Subramaniam Badrinath", "India", "Batter", 75, "BAT"),
    ("Sourav Ganguly", "India", "Batter", 150, "BAT"),
    ("Kevin Pietersen", "Overseas", "Batter", 150, "BAT"),
    ("Chris Lynn", "Overseas", "Batter", 100, "BAT"),
    ("Tim David", "Overseas", "Batter", 100, "BAT"),

    # --- WICKETKEEPERS (18) ---
    ("MS Dhoni", "India", "Wicketkeeper", 200, "WK"),
    ("KL Rahul", "India", "Wicketkeeper", 200, "WK"),
    ("Dinesh Karthik", "India", "Wicketkeeper", 150, "WK"),
    ("Robin Uthappa", "India", "Wicketkeeper", 150, "WK"),
    ("Sanju Samson", "India", "Wicketkeeper", 150, "WK"),
    ("Jos Buttler", "Overseas", "Wicketkeeper", 200, "WK"),
    ("Rishabh Pant", "India", "Wicketkeeper", 200, "WK"),
    ("Quinton de Kock", "Overseas", "Wicketkeeper", 150, "WK"),
    ("Ishan Kishan", "India", "Wicketkeeper", 150, "WK"),
    ("Wriddhiman Saha", "India", "Wicketkeeper", 100, "WK"),
    ("Nicholas Pooran", "Overseas", "Wicketkeeper", 200, "WK"),
    ("Adam Gilchrist", "Overseas", "Wicketkeeper", 200, "WK"),
    ("Brendon McCullum", "Overseas", "Wicketkeeper", 200, "WK"),
    ("Parthiv Patel", "India", "Wicketkeeper", 100, "WK"),
    ("Heinrich Klaasen", "Overseas", "Wicketkeeper", 200, "WK"),
    ("Kumar Sangakkara", "Overseas", "Wicketkeeper", 150, "WK"),
    ("Jonny Bairstow", "Overseas", "Wicketkeeper", 150, "WK"),
    ("Phil Salt", "Overseas", "Wicketkeeper", 150, "WK"),

    # --- ALL-ROUNDERS (60) ---
    ("Ravindra Jadeja", "India", "All-rounder", 200, "AR"),
    ("Sunil Narine", "Overseas", "All-rounder", 200, "AR"),
    ("Andre Russell", "Overseas", "All-rounder", 200, "AR"),
    ("Shane Watson", "Overseas", "All-rounder", 200, "AR"),
    ("Kieron Pollard", "Overseas", "All-rounder", 200, "AR"),
    ("Dwayne Bravo", "Overseas", "All-rounder", 200, "AR"),
    ("Hardik Pandya", "India", "All-rounder", 200, "AR"),
    ("Yusuf Pathan", "India", "All-rounder", 150, "AR"),
    ("Rashid Khan", "Overseas", "All-rounder", 200, "AR"),
    ("Axar Patel", "India", "All-rounder", 150, "AR"),
    ("Glenn Maxwell", "Overseas", "All-rounder", 150, "AR"),
    ("Jacques Kallis", "Overseas", "All-rounder", 200, "AR"),
    ("Yuvraj Singh", "India", "All-rounder", 150, "AR"),
    ("Krunal Pandya", "India", "All-rounder", 150, "AR"),
    ("Abhishek Sharma", "India", "All-rounder", 150, "AR"),
    ("Marcus Stoinis", "Overseas", "All-rounder", 150, "AR"),
    ("Irfan Pathan", "India", "All-rounder", 150, "AR"),
    ("Albie Morkel", "Overseas", "All-rounder", 150, "AR"),
    ("Pat Cummins", "Overseas", "All-rounder", 200, "AR"),
    ("Shivam Dube", "India", "All-rounder", 150, "AR"),
    ("Sam Curran", "Overseas", "All-rounder", 150, "AR"),
    ("Chris Morris", "Overseas", "All-rounder", 150, "AR"),
    ("Shakib Al Hasan", "Overseas", "All-rounder", 150, "AR"),
    ("JP Duminy", "Overseas", "All-rounder", 150, "AR"),
    ("Riyan Parag", "India", "All-rounder", 100, "AR"),
    ("Liam Livingstone", "Overseas", "All-rounder", 150, "AR"),
    ("Moeen Ali", "Overseas", "All-rounder", 150, "AR"),
    ("Shardul Thakur", "India", "All-rounder", 100, "AR"),
    ("Mitchell Marsh", "Overseas", "All-rounder", 150, "AR"),
    ("Aiden Markram", "Overseas", "All-rounder", 150, "AR"),
    ("Cameron Green", "Overseas", "All-rounder", 150, "AR"),
    ("Venkatesh Iyer", "India", "All-rounder", 150, "AR"),
    ("Rahul Tewatia", "India", "All-rounder", 100, "AR"),
    ("Washington Sundar", "India", "All-rounder", 100, "AR"),
    ("Ben Stokes", "Overseas", "All-rounder", 200, "AR"),
    ("Andrew Symonds", "Overseas", "All-rounder", 150, "AR"),
    ("Tillakaratne Dilshan", "Overseas", "All-rounder", 150, "AR"),
    ("Sanath Jayasuriya", "Overseas", "All-rounder", 150, "AR"),
    ("James Faulkner", "Overseas", "All-rounder", 150, "AR"),
    ("Moises Henriques", "Overseas", "All-rounder", 100, "AR"),
    ("Rajat Bhatia", "India", "All-rounder", 75, "AR"),
    ("Stuart Binny", "India", "All-rounder", 75, "AR"),
    ("Vijay Shankar", "India", "All-rounder", 75, "AR"),
    ("Deepak Hooda", "India", "All-rounder", 75, "AR"),
    ("Jason Holder", "Overseas", "All-rounder", 100, "AR"),
    ("Wanindu Hasaranga", "Overseas", "All-rounder", 150, "AR"),
    ("Mitchell Santner", "Overseas", "All-rounder", 100, "AR"),
    ("Marco Jansen", "Overseas", "All-rounder", 100, "AR"),
    ("Will Jacks", "Overseas", "All-rounder", 100, "AR"),
    ("Rachin Ravindra", "Overseas", "All-rounder", 100, "AR"),
    ("Romario Shepherd", "Overseas", "All-rounder", 100, "AR"),
    ("Nitish Kumar Reddy", "India", "All-rounder", 100, "AR"),
    ("Shahbaz Ahmed", "India", "All-rounder", 75, "AR"),
    ("Harpreet Brar", "India", "All-rounder", 75, "AR"),
    ("Kedar Jadhav", "India", "All-rounder", 75, "AR"),
    ("Dwayne Smith", "Overseas", "All-rounder", 100, "AR"),
    ("David Hussey", "Overseas", "All-rounder", 100, "AR"),
    ("Daniel Christian", "Overseas", "All-rounder", 100, "AR"),
    ("Thisara Perera", "Overseas", "All-rounder", 100, "AR"),
    ("Johan Botha", "Overseas", "All-rounder", 75, "AR"),

    # --- FAST BOWLERS (42) ---
    ("Jasprit Bumrah", "India", "Fast bowler", 200, "FAST"),
    ("Lasith Malinga", "Overseas", "Fast bowler", 200, "FAST"),
    ("Bhuvneshwar Kumar", "India", "Fast bowler", 200, "FAST"),
    ("Mohammed Shami", "India", "Fast bowler", 200, "FAST"),
    ("Trent Boult", "Overseas", "Fast bowler", 200, "FAST"),
    ("Kagiso Rabada", "Overseas", "Fast bowler", 200, "FAST"),
    ("Arshdeep Singh", "India", "Fast bowler", 150, "FAST"),
    ("Mohammed Siraj", "India", "Fast bowler", 150, "FAST"),
    ("Dale Steyn", "Overseas", "Fast bowler", 200, "FAST"),
    ("Zaheer Khan", "India", "Fast bowler", 150, "FAST"),
    ("Umesh Yadav", "India", "Fast bowler", 100, "FAST"),
    ("Harshal Patel", "India", "Fast bowler", 150, "FAST"),
    ("Sandeep Sharma", "India", "Fast bowler", 100, "FAST"),
    ("Ishant Sharma", "India", "Fast bowler", 100, "FAST"),
    ("Ashish Nehra", "India", "Fast bowler", 150, "FAST"),
    ("Deepak Chahar", "India", "Fast bowler", 150, "FAST"),
    ("Mitchell Starc", "Overseas", "Fast bowler", 200, "FAST"),
    ("Josh Hazlewood", "Overseas", "Fast bowler", 150, "FAST"),
    ("Jofra Archer", "Overseas", "Fast bowler", 200, "FAST"),
    ("Morne Morkel", "Overseas", "Fast bowler", 150, "FAST"),
    ("Praveen Kumar", "India", "Fast bowler", 100, "FAST"),
    ("Vinay Kumar", "India", "Fast bowler", 100, "FAST"),
    ("Mohit Sharma", "India", "Fast bowler", 100, "FAST"),
    ("Avesh Khan", "India", "Fast bowler", 150, "FAST"),
    ("Khaleel Ahmed", "India", "Fast bowler", 100, "FAST"),
    ("T Natarajan", "India", "Fast bowler", 100, "FAST"),
    ("Matheesha Pathirana", "Overseas", "Fast bowler", 150, "FAST"),
    ("Prasidh Krishna", "India", "Fast bowler", 150, "FAST"),
    ("Jaydev Unadkat", "India", "Fast bowler", 100, "FAST"),
    ("Dhawal Kulkarni", "India", "Fast bowler", 75, "FAST"),
    ("Munaf Patel", "India", "Fast bowler", 100, "FAST"),
    ("RP Singh", "India", "Fast bowler", 100, "FAST"),
    ("Lakshmipathy Balaji", "India", "Fast bowler", 100, "FAST"),
    ("Mitchell McClenaghan", "Overseas", "Fast bowler", 100, "FAST"),
    ("Mitchell Johnson", "Overseas", "Fast bowler", 150, "FAST"),
    ("Brett Lee", "Overseas", "Fast bowler", 150, "FAST"),
    ("Mustafizur Rahman", "Overseas", "Fast bowler", 150, "FAST"),
    ("Anrich Nortje", "Overseas", "Fast bowler", 150, "FAST"),
    ("Lockie Ferguson", "Overseas", "Fast bowler", 150, "FAST"),
    ("Tushar Deshpande", "India", "Fast bowler", 100, "FAST"),
    ("Harshit Rana", "India", "Fast bowler", 100, "FAST"),
    ("Yash Dayal", "India", "Fast bowler", 100, "FAST"),

    # --- SPINNERS (18) ---
    ("Yuzvendra Chahal", "India", "Spin bowler", 200, "SPIN"),
    ("Ravichandran Ashwin", "India", "Spin bowler", 200, "SPIN"),
    ("Piyush Chawla", "India", "Spin bowler", 150, "SPIN"),
    ("Amit Mishra", "India", "Spin bowler", 150, "SPIN"),
    ("Harbhajan Singh", "India", "Spin bowler", 150, "SPIN"),
    ("Kuldeep Yadav", "India", "Spin bowler", 150, "SPIN"),
    ("Varun Chakravarthy", "India", "Spin bowler", 150, "SPIN"),
    ("Imran Tahir", "Overseas", "Spin bowler", 150, "SPIN"),
    ("Ravi Bishnoi", "India", "Spin bowler", 150, "SPIN"),
    ("Shane Warne", "Overseas", "Spin bowler", 200, "SPIN"),
    ("Muttiah Muralitharan", "Overseas", "Spin bowler", 200, "SPIN"),
    ("Anil Kumble", "India", "Spin bowler", 200, "SPIN"),
    ("Pragyan Ojha", "India", "Spin bowler", 100, "SPIN"),
    ("Rahul Chahar", "India", "Spin bowler", 100, "SPIN"),
    ("Noor Ahmad", "Overseas", "Spin bowler", 150, "SPIN"),
    ("Maheesh Theekshana", "Overseas", "Spin bowler", 100, "SPIN"),
    ("Karn Sharma", "India", "Spin bowler", 75, "SPIN"),
    ("R Sai Kishore", "India", "Spin bowler", 100, "SPIN"),
]

# Verify 180 unique players
assert len(CLASSIC_ROSTER) == 180, f"Expected 180, got {len(CLASSIC_ROSTER)}"
assert len({norm_key(p[0]) for p in CLASSIC_ROSTER}) == 180, "Duplicate player in CLASSIC_ROSTER"


def career_impact_score(c, role_code, seasons_count):
    matches, inns, runs, balls, outs, hs, _, fifties, hundreds, fours, sixes, b_m, legal, conc, wkts, *_ = c
    bat_avg = runs / max(outs, 1)
    bat_sr = (100 * runs / balls) if balls else 0
    bowl_econ = (6 * conc / legal) if legal else 10.5
    bat_val = (runs / 100.0) + min(bat_avg, 55) * 0.45 + min(bat_sr, 175) * 0.12 + fifties * 0.6 + hundreds * 1.8
    bowl_val = (wkts * 0.65) + max(0, (9.5 - bowl_econ) * 6.0) * min(1, legal / 400)
    longevity = min(matches, 250) * 0.12 + seasons_count * 1.1
    if role_code in ('BAT', 'WK'):
        return bat_val + longevity + (0.4 * bowl_val)
    if role_code in ('FAST', 'SPIN'):
        return bowl_val + longevity + (0.25 * bat_val)
    return 0.8 * bat_val + 0.85 * bowl_val + longevity


# Build classic entries grouped by role, sorted by career score, placed into 18 sets of 10
by_role = defaultdict(list)
missing_classic = []
classic_pids = {}

for name, country, role, base, code in CLASSIC_ROSTER:
    pid = resolve_pid(name)
    if not pid:
        missing_classic.append(name)
        continue
    c = career[pid]
    sc = len(career_seasons[pid])
    initials = ''.join(part[0] for part in name.split()[:2]).upper()
    # Most frequent IPL franchise for iconic badge
    top_team = max(team_counts[pid].items(), key=lambda kv: kv[1])[0]
    agg = [c[0], c[2], c[3], c[4], c[14], c[12], c[13]]
    score = career_impact_score(c, code, sc)
    classic_pids[norm_key(name)] = pid
    by_role[code].append((score, [name, country, role, base, initials, '', agg, code, top_team]))

assert not missing_classic, f"Missing classic players in Cricsheet: {missing_classic}"

for code in by_role:
    by_role[code].sort(key=lambda item: (-item[0], item[1][0]))

classic_rows = []
for band in range(6):
    # Set 3*band + 1: 7 BAT + 3 WK
    s_bat = f"Set {3*band + 1:02d}"
    for _, row in by_role['BAT'][band*7:(band+1)*7]:
        row[5] = s_bat
        classic_rows.append(row)
    for _, row in by_role['WK'][band*3:(band+1)*3]:
        row[5] = s_bat
        classic_rows.append(row)
    # Set 3*band + 2: 10 AR
    s_ar = f"Set {3*band + 2:02d}"
    for _, row in by_role['AR'][band*10:(band+1)*10]:
        row[5] = s_ar
        classic_rows.append(row)
    # Set 3*band + 3: 7 FAST + 3 SPIN
    s_bowl = f"Set {3*band + 3:02d}"
    for _, row in by_role['FAST'][band*7:(band+1)*7]:
        row[5] = s_bowl
        classic_rows.append(row)
    for _, row in by_role['SPIN'][band*3:(band+1)*3]:
        row[5] = s_bowl
        classic_rows.append(row)

assert len(classic_rows) == 180

Path('public/classic-players.js').write_text(
    '// 180 legendary & top IPL players across 2008-2026 eras (Cricsheet career aggregates). Fantasy/historical mode.\n'
    'export const classicPlayers = [\n'
    + ',\n'.join('  ' + json.dumps(r, separators=(',', ':')) for r in classic_rows)
    + '\n];\n',
    encoding='utf-8'
)

# Now build public/season-stats.js for ALL players in existing pools + classicPlayers
all_names = {}
for mod in ['active-players.js', 'classic-players.js', 'ranked-players.js', 'players.js', 'experienced.js', 'custom-players.js']:
    for line in (Path('public') / mod).read_text().splitlines():
        if line.lstrip().startswith('["'):
            row = json.loads(line.strip().rstrip(','))
            all_names.setdefault(norm_key(row[0]), row[0])

mock_text = Path('public/mock-auction.js').read_text()
for line in mock_text.splitlines():
    if line.lstrip().startswith('["'):
        row = json.loads(line.strip().rstrip(','))
        all_names.setdefault(norm_key(row[0]), row[0])
    elif re.match(r'^  [A-Z]{3}:', line):
        _, squad = json.loads(line.split(':', 1)[1].strip().rstrip(','))
        for n in squad:
            n = n.rstrip('*')
            all_names.setdefault(norm_key(n), n)

stats_out = {}
career_out = {}
for nk, orig_name in sorted(all_names.items()):
    pid = classic_pids.get(nk) or resolve_pid(orig_name)
    if not pid:
        continue
    seasons_map = {}
    for yr in RECENT_SEASONS:
        st = per_season[pid].get(yr)
        if st and st[0] > 0:
            seasons_map[yr] = st
    rec_team = latest_team[pid][1] if pid in latest_team else None
    if seasons_map or rec_team:
        stats_out[nk] = {'t': rec_team, 's': seasons_map}
    c = career[pid]
    if c[0] > 0:
        career_out[nk] = [*c, len(career_seasons[pid])]

Path('public/season-stats.js').write_text(
    '// Verified Cricsheet IPL season-by-season (2024-2026) and all-time career stats (2008-2026).\n'
    'export const RECENT_IPL_SEASONS = ["2024","2025","2026"];\n'
    'export const seasonStats = {\n'
    + ',\n'.join(f'  {json.dumps(k)}:{json.dumps(v, separators=(",", ":"))}' for k, v in stats_out.items())
    + '\n};\n'
    'export const careerStats = {\n'
    + ',\n'.join(f'  {json.dumps(k)}:{json.dumps(v, separators=(",", ":"))}' for k, v in career_out.items())
    + '\n};\n',
    encoding='utf-8'
)

print(f'Generated public/classic-players.js ({len(classic_rows)} players)')
print(f'Generated public/season-stats.js ({len(stats_out)} recent-season entries, {len(career_out)} career entries)')
print('Size classic-players.js:', Path('public/classic-players.js').stat().st_size, 'bytes')
print('Size season-stats.js:', Path('public/season-stats.js').stat().st_size, 'bytes')
