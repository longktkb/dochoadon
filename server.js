import express from "express";
import multer from "multer";
import fs from "fs";
import sharp from "sharp";
import OpenAI from "openai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
const port = 3000;
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const upload = multer({ dest:"uploads/" });

app.use(express.json());
app.use(express.urlencoded({extended:true}));
app.use(express.static("public"));

function parseMoney(s){
  if(!s) return null;
  let t=String(s).replace(/[^\d,.\-]/g,"");
  if(t.includes(",")&&t.includes(".")){
    const last=Math.max(t.lastIndexOf(","),t.lastIndexOf("."));
    t=t.replace(/[.,]/g,(m,i)=>i===last?".":"");
  }else t=t.replace(/[.,]/g,"");
  const n=Number(t); return isNaN(n)?null:n;
}
function fmtVN(v){ 
  if(v==null||v==="") return ""; 
  const n=Number(v); 
  if(!isFinite(n)) return v; 
  return new Intl.NumberFormat("vi-VN").format(n);
}
function formatMST(mst){
  if(!mst) return "";
  const digits = mst.replace(/\D/g,"");
  if(digits.length === 10) return digits;
  if(digits.length === 13) return digits.slice(0,10) + "-" + digits.slice(10,13);
  return mst;
}

app.post("/upload", upload.array("files"), async(req,res)=>{
  try{
    let results=[];
    for(const file of req.files){
      const path=`uploads/c_${Date.now()}_${file.originalname}.jpg`;
      await sharp(file.path).resize({width:1280,withoutEnlargement:true}).jpeg({quality:70}).toFile(path);
      const img=fs.readFileSync(path).toString("base64");
      const url=`data:image/jpeg;base64,${img}`;

      const comp=await openai.chat.completions.create({
        model:"gpt-4o-mini",
        messages:[{role:"user",content:[
          {type:"text",text:`Trích xuất hóa đơn thành JSON:
{
 "summary":{"soHoaDon":"","kyHieu":"","ngay":"","nguoiBan":"","mstNguoiBan":"","nguoiMua":"","mstNguoiMua":"","tienHang":"","tienThue":"","tongTien":"","vatRatePercent":""},
 "items":[{"name":"","unit":"","qty":"","unitPrice":"","amount":"","isSummaryRow":false,"nameConfidence":0.0}]
}

Quy tắc:
- Giữ nguyên số liệu OCR được, không tự chế biến.
- Một mặt hàng = một dòng có ĐVT, SL, đơn giá, thành tiền.
- Dòng cộng, thuế, tổng => isSummaryRow=true.
- Tên hàng hóa giữ nguyên như hóa đơn gốc, không viết lại.
`} ,{type:"image_url",image_url:{url}} ]}],
        response_format:{type:"json_object"}
      });

      const out=JSON.parse(comp.choices[0].message.content||"{}");
      const sum=out.summary||{}; 
      const items=Array.isArray(out.items)?out.items:[];
      const real=items.filter(it=>!it.isSummaryRow && (it.amount||it.qty||it.unitPrice||it.unit));

      const names=real.map(it=>it.name||"").join("\n");
      const notes=[];
      if(real.length>1) notes.push("Hoá đơn có nhiều mặt hàng");
      if(real.some(it=>it.nameConfidence<0.6)) notes.push("AI tự đoán tên hàng");

      const g=parseMoney(sum.tienHang);
      const t=parseMoney(sum.tienThue);
      const tot=parseMoney(sum.tongTien);

      if (t!=null && g!=null && t > g) {
        notes.push("Số liệu thuế bất thường, cần kiểm tra lại");
      }
      if (g!=null && t!=null && tot!=null && Math.abs((g+t)-tot) > 500) {
        notes.push("Tổng tiền không khớp cộng hàng + thuế");
      }

      results.push({
        file:file.originalname,
        soHoaDon: sum.soHoaDon||"",
        kyHieu: sum.kyHieu||"",
        ngay: sum.ngay||"",
        nguoiBan: sum.nguoiBan||"",
        mstNguoiBan: formatMST(sum.mstNguoiBan),
        nguoiMua: sum.nguoiMua||"",
        mstNguoiMua: formatMST(sum.mstNguoiMua),
        tenHangHoaDichVu: names,
        tienHang: fmtVN(sum.tienHang),
        tienThue: fmtVN(sum.tienThue),
        tongTien: fmtVN(sum.tongTien),
        ghiChu: notes.join("; ")
      });

      fs.unlinkSync(file.path); fs.unlinkSync(path);
    }
    res.json({success:true,data:results});
  }catch(e){ 
    console.error(e); 
    res.json({success:false,error:e.message}); 
  }
});

app.listen(port,()=>console.log(`🚀 Server chạy tại http://localhost:${port}`));
