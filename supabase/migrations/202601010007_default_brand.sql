insert into public.shops(id,name,address,phone,gstin,state,paper,print_artwork,use_paper_artwork)
values(
  'b62a4b79-eaaf-4b55-935c-7b6678b431f0','Vedha Mobiles',
  'No.586, A.K.T. Nagar, Vellingapattarai, Orikkai, Kanchipuram-2',
  '9789590624','33CWAPD1560N1ZQ','Tamil Nadu','A5',true,false
);

insert into public.categories(shop_id,name)
select 'b62a4b79-eaaf-4b55-935c-7b6678b431f0', category
from unnest(array['Mobile Phones','Back Covers','Tempered Glass','Chargers','USB Cables','Earphones','Headphones','Power Banks',
  'Smart Watches','Bluetooth Accessories','Mobile Batteries','Mobile Displays','Spare Parts','Repair Services','General Products']) category;

