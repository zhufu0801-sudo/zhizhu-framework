import nodemailer from 'nodemailer';
export function configuredMailer(env=process.env){
 if(!env.ZHIZHU_SMTP_HOST)return undefined;
 if(!env.ZHIZHU_MAIL_FROM||!env.ZHIZHU_SMTP_USER||!env.ZHIZHU_SMTP_PASSWORD)throw Error('邮箱发送配置不完整');
 const port=Number(env.ZHIZHU_SMTP_PORT||465);if(![465,587].includes(port))throw Error('SMTP仅允许465或587的TLS连接');
 const transport=nodemailer.createTransport({host:env.ZHIZHU_SMTP_HOST,port,secure:port===465,requireTLS:true,auth:{user:env.ZHIZHU_SMTP_USER,pass:env.ZHIZHU_SMTP_PASSWORD},tls:{rejectUnauthorized:true,minVersion:'TLSv1.2'},disableFileAccess:true,disableUrlAccess:true,logger:false,debug:false,connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});
 return message=>transport.sendMail({from:env.ZHIZHU_MAIL_FROM,...message});
}
