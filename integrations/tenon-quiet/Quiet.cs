using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.IO;
using System.Threading;
using System.Text;
public class Quiet {
 static string dir=AppDomain.CurrentDomain.BaseDirectory;

 public class Step {public string type {get;set;}}
 public class Rule {
  public bool enabled {get;set;} public string trigger {get;set;}
  public bool exclusive {get;set;} public bool runOnStartup {get;set;}
  public Step[] actions {get;set;}
 }
 public class Settings {public bool paused {get;set;}}
 static T Json<T>(string file){
  using(var f=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete)){
   if(f.Length>2097152)throw new InvalidDataException();
   using(var r=new StreamReader(f))
    return new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<T>(r.ReadToEnd());
  }
 }
 static bool Enabled(string root){
  var state=Path.Combine(root,"state.json");
  if(File.Exists(state)&&Json<Settings>(state).paused)return false;
  foreach(var rule in Json<Rule[]>(Path.Combine(root,"rules.json"))){
   if(!rule.enabled||rule.trigger!="session-lock")continue;
   if(!rule.runOnStartup&&rule.actions!=null&&Array.Exists(rule.actions,a=>a.type=="lock-quiet"))return true;
   if(rule.exclusive)break;
  }
  return false;
 }
 static string Config(){return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"com.forui.tauri","legionauto");}
 static bool Confirm(){
  if(Plan()!=quiet)return false;
  for(int i=0;i<ids.Length;i++){
   uint d,s,b;
   if(CM_Locate_DevNodeW(out d,ids[i],0)!=0||CM_Get_DevNode_Status(out s,out b,d,0)!=0||b!=22)return false;
  }
  return true;
 }

 static string[] ids;
 static string[] ReadMice(){
  string[] list=File.ReadAllLines(dir+"mice.txt");
  if(list.Length==0||list.Length>16)throw new InvalidDataException();
  foreach(string id in list){
   if(!id.StartsWith(@"HID\",StringComparison.OrdinalIgnoreCase)||id.Contains(".."))throw new InvalidDataException();
   string cls=Microsoft.Win32.Registry.GetValue(@"HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Enum\"+id,"ClassGUID",null) as string;
   if(cls!=null&&!String.Equals(cls,"{4d36e96f-e325-11ce-bfc1-08002be10318}",StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
  }
  return list;
 } static Guid normal=new Guid("381b4222-f694-41f0-9685-ff5bb260df2e"),quiet=new Guid("e48cd133-fc1d-4b2c-920a-1e1bc8e08139");
 [DllImport("powrprof")] static extern uint PowerSetActiveScheme(IntPtr h,ref Guid g);
 [DllImport("powrprof")] static extern uint PowerGetActiveScheme(IntPtr h,out IntPtr p);
 [DllImport("kernel32")] static extern IntPtr LocalFree(IntPtr p);
 [DllImport("cfgmgr32",CharSet=CharSet.Unicode)] static extern uint CM_Locate_DevNodeW(out uint d,string name,uint f);
 [DllImport("cfgmgr32")] static extern uint CM_Disable_DevNode(uint d,uint f);
 [DllImport("cfgmgr32")] static extern uint CM_Enable_DevNode(uint d,uint f);
 [DllImport("cfgmgr32")] static extern uint CM_Get_DevNode_Status(out uint s,out uint problem,uint d,uint f);
 [DllImport("wtsapi32")] static extern bool WTSQuerySessionInformationW(IntPtr h,int sid,int cls,out IntPtr p,out int n);
 [DllImport("wtsapi32")] static extern void WTSFreeMemory(IntPtr p);
 static int sid=Process.GetCurrentProcess().SessionId;
 static int State(){
  IntPtr p;int n;
  if(!WTSQuerySessionInformationW(IntPtr.Zero,sid,25,out p,out n))return -1;
  try{return n>=20&&Marshal.ReadInt32(p)==1&&Marshal.ReadInt32(p,8)==sid?Marshal.ReadInt32(p,16):-1;}
  finally{WTSFreeMemory(p);}
 }
 static void Log(string s){try{File.AppendAllText(dir+"quiet.log",DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")+" "+s+Environment.NewLine);}catch{}}
 static Guid Plan(){
  IntPtr p;if(PowerGetActiveScheme(IntPtr.Zero,out p)!=0)return Guid.Empty;
  try{return (Guid)Marshal.PtrToStructure(p,typeof(Guid));}finally{LocalFree(p);}
 }
 static void Mouse(int i,bool stop){
  string mark=dir+"mouse"+i+".state";
  if(!stop&&!File.Exists(mark))return;
  uint d,s,b;
  if(CM_Locate_DevNodeW(out d,ids[i],0)!=0||CM_Get_DevNode_Status(out s,out b,d,0)!=0){Log("mouse "+i+" absent");return;}
  if(stop&&b!=0){Log("mouse "+i+" prior problem "+b);return;}
  if(!stop&&b==0){File.Delete(mark);return;}
  if(stop)File.WriteAllText(mark,"temporary");
  uint rc=stop?CM_Disable_DevNode(d,4):CM_Enable_DevNode(d,0);
  uint read=CM_Get_DevNode_Status(out s,out b,d,0);
  Log("mouse "+i+" pause="+stop+" result="+rc+" read="+read+" problem="+b);
  if((!stop&&read==0&&b==0)||(stop&&rc!=0&&b==0))File.Delete(mark);
 }
 
 static void Apply(bool on){
  Log("tenon-rule locked="+on+" WTS="+State()+" before="+Plan());
  if(Plan()==(on?normal:quiet)){
   Guid dest=on?quiet:normal;
   Log("power result "+PowerSetActiveScheme(IntPtr.Zero,ref dest)+" active "+Plan());
  }
  for(int i=0;i<ids.Length;i++)try{Mouse(i,on);}catch(Exception e){Log(e.Message);}
 }
 static int Main(string[] a){
  if(a.Length==2&&a[0]=="check")return Enabled(a[1])?0:2;
  ids=ReadMice();
  if(a.Length==1&&a[0]=="restore"){
   try{
    File.Delete(dir+"locked.ok");
    Apply(false);
    return 0;
   }catch(Exception e){Log(e.Message);return 1;}
  }
  if(a.Length==1&&a[0]=="probe"){
   Log("probe WTS="+State()+" plan="+Plan());
   for(int i=0;i<ids.Length;i++){uint d;Log("locate "+i+" "+CM_Locate_DevNodeW(out d,ids[i],0));}
   return State()==1?0:1;
  }
  try{
   File.Delete(dir+"locked.ok");
   bool on=a.Length==0 && State()==0 && Enabled(Config());
   if(on&&State()!=0)on=false;
   Apply(on);
   if(on&&State()!=0)Apply(false);
   else if(on&&Confirm())File.WriteAllText(dir+"locked.ok","ok");
   else if(on){Log("partial lock; check power and mouse state");return 3;}
   return 0;
  }catch(Exception e){Log(e.Message);try{Apply(false);}catch{}return 1;}
 }
}


